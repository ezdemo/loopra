package localembedding

import (
	"bufio"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/ezdemo/looprax/internal/infrastructure/processtree"
)

// Runtime keeps at most one model resident. Its process and all requests stop when the application shuts down.
type Runtime struct {
	dir    string
	ctx    context.Context
	cancel context.CancelFunc
	slot   chan struct{}
	active *runningModel // owned by holders of slot
}

type runningModel struct {
	id, endpoint, key string
	tree              *processtree.Tree
	done              chan struct{}
}

func New(dir string) *Runtime {
	ctx, cancel := context.WithCancel(context.Background())
	return &Runtime{dir: dir, ctx: ctx, cancel: cancel, slot: make(chan struct{}, 1)}
}

func (r *Runtime) Close(ctx context.Context) error {
	r.cancel()
	select {
	case r.slot <- struct{}{}:
		defer func() { <-r.slot }()
	case <-ctx.Done():
		return ctx.Err()
	}
	if r.active != nil {
		if err := r.active.stop(ctx); err != nil {
			return err
		}
		r.active = nil
	}
	return nil
}

func (r *Runtime) requestContext(ctx context.Context) (context.Context, func()) {
	ctx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(r.ctx, cancel)
	if r.ctx.Err() != nil {
		cancel()
	}
	return ctx, func() { stop(); cancel() }
}

// WithModel keeps the model from being replaced while the caller is using its endpoint.
func (r *Runtime) WithModel(ctx context.Context, model Model, run func(context.Context, string, string) error) error {
	ctx, stop := r.requestContext(ctx)
	defer stop()
	select {
	case r.slot <- struct{}{}:
		defer func() { <-r.slot }()
	case <-ctx.Done():
		return ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if r.active != nil && (r.active.id != model.ID || r.active.exited()) {
		if err := r.active.stop(ctx); err != nil {
			return err
		}
		r.active = nil
	}
	if r.active == nil {
		startup, cancel := context.WithTimeout(ctx, 45*time.Second)
		defer cancel()
		active, err := r.start(startup, model)
		if err != nil {
			return err
		}
		r.active = active
	}
	return run(ctx, r.active.endpoint, r.active.key)
}

func (p *runningModel) exited() bool {
	select {
	case <-p.done:
		return true
	default:
		return false
	}
}

func (p *runningModel) stop(ctx context.Context) error {
	if err := p.tree.Kill(); err != nil {
		return err
	}
	select {
	case <-p.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (r *Runtime) start(ctx context.Context, model Model) (*runningModel, error) {
	exe := runtimeExecutable(r.runtimeDir())
	if exe == "" || !r.Installed(model) {
		return nil, errors.New("local model or runtime missing")
	}
	exe, err := filepath.Abs(exe)
	if err != nil {
		return nil, err
	}
	modelPath, err := filepath.Abs(r.modelPath(model))
	if err != nil {
		return nil, err
	}
	p := &runningModel{id: model.ID, key: rand.Text(), done: make(chan struct{})}
	length := strconv.Itoa(model.context)
	cmd := exec.CommandContext(r.ctx, exe, "--model", modelPath, "--host", "127.0.0.1", "--port", "0",
		"--embedding", "--pooling", model.pooling, "--ctx-size", length, "--batch-size", length, "--ubatch-size", length,
		"--parallel", "1", "--threads", "4", "--gpu-layers", "0", "--no-webui", "--no-warmup")
	cmd.Dir = filepath.Dir(exe)
	cmd.Env = []string{"LLAMA_API_KEY=" + p.key}
	for _, name := range []string{"PATH", "HOME", "TMPDIR", "TMP", "TEMP", "USERPROFILE", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL"} {
		if value, ok := os.LookupEnv(name); ok {
			cmd.Env = append(cmd.Env, name+"="+value)
		}
	}
	read, write, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	cmd.Stdout, cmd.Stderr = write, write
	p.tree, err = processtree.Start(cmd)
	write.Close()
	if err != nil {
		read.Close()
		return nil, err
	}
	ready := make(chan int, 1)
	go func() {
		defer read.Close()
		scanner := bufio.NewScanner(read)
		for scanner.Scan() {
			if _, tail, ok := strings.Cut(scanner.Text(), "listening on http://127.0.0.1:"); ok {
				port, err := strconv.Atoi(strings.TrimSpace(tail))
				if err == nil && port > 0 && port <= 65535 {
					select {
					case ready <- port:
					default:
					}
				}
			}
		}
	}()
	go func() {
		defer close(p.done)
		_ = cmd.Wait()
		_ = p.tree.Kill()
	}()
	select {
	case port := <-ready:
		p.endpoint = fmt.Sprintf("http://127.0.0.1:%d/v1/embeddings", port)
		return p, nil
	case <-ctx.Done():
		return nil, errors.Join(ctx.Err(), p.tree.Kill())
	case <-p.done:
		return nil, errors.New("local inference process exited before loading the model")
	}
}

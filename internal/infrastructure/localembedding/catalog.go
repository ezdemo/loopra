// Package localembedding installs verified GGUF models and manages their local inference process.
package localembedding

import (
	"fmt"
	"os"
	"runtime"
	"slices"
	"strings"
)

const release = "b12977"

// LOOPRA_LOCAL_MODEL_DOWNLOAD_SOURCE=direct skips the China mirrors.
const downloadSourceEnv = "LOOPRA_LOCAL_MODEL_DOWNLOAD_SOURCE"

type artifact struct {
	url, mirror, digest string
}

func (a artifact) sources() []string {
	if a.mirror == "" || strings.EqualFold(os.Getenv(downloadSourceEnv), "direct") {
		return []string{a.url}
	}
	return []string{a.mirror, a.url}
}

type Model struct {
	ID    string `json:"id"`
	Bytes int64  `json:"bytes"`

	artifact
	pooling string
	context int
}

var catalog = []Model{
	{"BAAI/bge-small-zh-v1.5", 26472640, artifact{
		"https://huggingface.co/CompendiumLabs/bge-small-zh-v1.5-gguf/resolve/5bf683e6a1bd454bbb60ba051088c50731d63fcb/bge-small-zh-v1.5-q8_0.gguf",
		"https://www.modelscope.cn/models/gubanjie/bge-small-zh-v1.5-q8_0.gguf/resolve/master/bge-small-zh-v1.5-q8_0.gguf",
		"5a88d266870fbd27c6f329df60de80e2d4cf3bbd5e6f080bd5c1b2e5abb12039",
	}, "cls", 512},
	{"jinaai/jina-embeddings-v2-base-zh", 172173344, artifact{
		"https://huggingface.co/gpustack/jina-embeddings-v2-base-zh-GGUF/resolve/d88f298a932db31c5640ed0d5d20dd86a0b5e26f/jina-embeddings-v2-base-zh-Q8_0.gguf",
		"https://www.modelscope.cn/models/gpustack/jina-embeddings-v2-base-zh-GGUF/resolve/master/jina-embeddings-v2-base-zh-Q8_0.gguf",
		"e5f354f1a831fb69f68a129262586e8c9f99017525174b728510fe83d5314abb",
	}, "mean", 8192},
	{"intfloat/multilingual-e5-large", 603097600, artifact{
		"https://huggingface.co/soichisumi/multilingual-e5-large-Q8_0-GGUF/resolve/aefacc2937c5710d215b9d20e1a02f0df0f79555/multilingual-e5-large-q8_0.gguf",
		"https://www.modelscope.cn/models/yingda/multilingual-e5-large-GGUF/resolve/master/multilingual-e5-large-Q8_0.gguf",
		"6fc086a43fa9f9a766ee664312ecf2f301ff24c89f866c64936e5b4c5099b3be",
	}, "mean", 512},
}

func DefaultModel() string { return catalog[0].ID }

func Models() []Model { return slices.Clone(catalog) }

func FindModel(id string) (Model, bool) {
	i := slices.IndexFunc(catalog, func(m Model) bool { return m.ID == id })
	if i < 0 {
		return Model{}, false
	}
	return catalog[i], true
}

func (m Model) Revision() string {
	return fmt.Sprintf("%s/%s/%s/%d", release, m.digest, m.pooling, m.InputBytes())
}

// InputBytes uses a conservative byte budget for byte-fallback tokens.
// Reserve space for special tokens, task prefixes and tokenizer normalization.
func (m Model) InputBytes() int { return m.context - 64 }

func runtimeArchive() (artifact, bool) {
	// Verified against the checksums published on the llama.cpp release.
	assets := map[string]struct{ file, digest string }{
		"darwin/arm64":  {"macos-arm64.tar.gz", "3eca6041c3a4e1a42c56136c34b88c55f5dc52028b8947f3e688548de1d7b1c9"},
		"darwin/amd64":  {"macos-x64.tar.gz", "3c8fd1a9910907f13bb47481499222bad2ad47d23772347cb1c16663ace83a0f"},
		"linux/amd64":   {"ubuntu-x64.tar.gz", "59087e9af2e630a53bc41949c297b69a34d8c2b5aa6b60e1aa1fe11804d0a76b"},
		"linux/arm64":   {"ubuntu-arm64.tar.gz", "529eec8ca95e3efda5bfe0adc5d9b14ea034dfeb43d6916028f75e74aa071b8d"},
		"linux/s390x":   {"ubuntu-s390x.tar.gz", "91c8e0f4a318ea6988c73b2b456408e7ec955baf474caa1bb828aab514959879"},
		"windows/amd64": {"win-cpu-x64.zip", "1c61e1b217253870cd32b1f8b066c8d9873776b30a3f26720f33468361dd78f8"},
		"windows/arm64": {"win-cpu-arm64.zip", "623c2062368a14660c16d837c6b9c71e36981f21ed0bb80e226ac631552f0782"},
	}
	asset, ok := assets[runtime.GOOS+"/"+runtime.GOARCH]
	if !ok {
		return artifact{}, false
	}
	url := "https://github.com/ggml-org/llama.cpp/releases/download/" + release + "/llama-" + release + "-bin-" + asset.file
	return artifact{url, "https://v4.gh-proxy.org/" + url, asset.digest}, true
}

func Supported() bool {
	_, ok := runtimeArchive()
	return ok
}

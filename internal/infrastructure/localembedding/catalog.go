// Package localembedding installs verified GGUF models and manages their local inference process.
package localembedding

import (
	"fmt"
	"runtime"
	"slices"
)

const release = "b12977"

type artifact struct {
	url, digest string
}

type Model struct {
	ID    string `json:"id"`
	Bytes int64  `json:"bytes"`

	artifact
	pooling string
	context int
}

var catalog = []Model{
	{"bge-m3", 634553760, artifact{
		"https://huggingface.co/ggml-org/bge-m3-Q8_0-GGUF/resolve/dbf568a44500c0448d2fb2fb140f19abacab593a/bge-m3-q8_0.gguf",
		"aa473d51f451a22f0fcf39ba3330c14bed38a385712b1113440f69df4047a173",
	}, "cls", 8192},
	{"nomic-embed-text-v1.5", 146146432, artifact{
		"https://huggingface.co/nomic-ai/nomic-embed-text-v1.5-GGUF/resolve/18d1044f4866e224159fce8c6fc5c4f3920176e7/nomic-embed-text-v1.5.Q8_0.gguf",
		"3e24342164b3d94991ba9692fdc0dd08e3fd7362e0aacc396a9a5c54a544c3b7",
	}, "mean", 2048},
}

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
	return artifact{"https://github.com/ggml-org/llama.cpp/releases/download/" + release + "/llama-" + release + "-bin-" + asset.file, asset.digest}, true
}

func Supported() bool {
	_, ok := runtimeArchive()
	return ok
}

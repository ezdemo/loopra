package knowledge

import (
	"context"
	"net/http"

	"github.com/ezdemo/looprax/internal/infrastructure/localembedding"
	"github.com/ezdemo/looprax/internal/infrastructure/logging"
)

type LocalModel struct {
	localembedding.Model
	Installed bool `json:"installed"`
}

type LocalModels struct {
	Supported bool         `json:"supported"`
	Models    []LocalModel `json:"models"`
}

func (s *Service) LocalModels() LocalModels {
	catalog := localembedding.Models()
	status := LocalModels{Supported: localembedding.Supported(), Models: make([]LocalModel, 0, len(catalog))}
	for _, m := range catalog {
		status.Models = append(status.Models, LocalModel{m, s.local.Installed(m)})
	}
	return status
}

func (s *Service) PullLocalModel(ctx context.Context, name string, progress func(int)) error {
	model, ok := localembedding.FindModel(name)
	if !ok {
		return bad("请选择列表中的向量模型")
	}
	if !localembedding.Supported() {
		return &Failure{http.StatusServiceUnavailable, "当前平台不支持本地向量模型，请使用远程 API"}
	}
	if !s.pulling.TryLock() {
		return &Failure{http.StatusConflict, "已有向量模型正在下载"}
	}
	defer s.pulling.Unlock()
	if err := s.local.Install(ctx, model, progress); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		logging.Warnf("knowledge", "local model installation failed: %v", err)
		return &Failure{http.StatusBadGateway, "模型下载失败，请检查网络和可用磁盘空间后重试"}
	}
	return nil
}

func (s *Service) Destroy(ctx context.Context) error { return s.local.Close(ctx) }

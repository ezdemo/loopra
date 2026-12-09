package controller

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"

	"github.com/ezdemo/looprax/internal/infrastructure/logging"
	"github.com/ezdemo/looprax/internal/model"
	"github.com/ezdemo/looprax/internal/service/knowledge"
)

func knowledgeReply(w http.ResponseWriter, status int, data any, err error) {
	if err == nil {
		writeOK(w, status, data)
		return
	}
	var failure *knowledge.Failure
	switch {
	case errors.As(err, &failure):
		writeFail(w, failure.HTTPStatus(), failure.Error())
	case errors.Is(err, context.DeadlineExceeded):
		writeFail(w, http.StatusGatewayTimeout, "知识库操作超时，请重试")
	default:
		logging.Warnf("knowledge", "operation failed: %v", err)
		writeFail(w, http.StatusInternalServerError, "知识库操作失败")
	}
}

func readKnowledgeRequest(w http.ResponseWriter, r *http.Request, body any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(body); err != nil {
		writeFail(w, http.StatusBadRequest, "知识库请求格式错误")
		return false
	}
	return true
}

func (s *Controller) knowledgeOverview(w http.ResponseWriter, r *http.Request) {
	data, err := s.knowledge.Overview()
	knowledgeReply(w, http.StatusOK, data, err)
}

func (s *Controller) knowledgeSettings(w http.ResponseWriter, r *http.Request) {
	var settings model.KnowledgeSettings
	if readKnowledgeRequest(w, r, &settings) {
		knowledgeReply(w, http.StatusOK, true, s.knowledge.SetSettings(settings))
	}
}

func (s *Controller) knowledgeTestModel(w http.ResponseWriter, r *http.Request) {
	var settings model.KnowledgeSettings
	if readKnowledgeRequest(w, r, &settings) {
		dimension, err := s.knowledge.TestModel(r.Context(), settings)
		knowledgeReply(w, http.StatusOK, dimension, err)
	}
}

func (s *Controller) knowledgeLocalModels(w http.ResponseWriter, _ *http.Request) {
	writeOK(w, http.StatusOK, s.knowledge.LocalModels())
}

func (s *Controller) knowledgePullModel(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Model string `json:"model"`
	}
	if !readKnowledgeRequest(w, r, &body) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Minute)
	defer cancel()
	var stream *sseWriter
	err := s.knowledge.PullLocalModel(ctx, body.Model, func(percent int) {
		if stream == nil {
			stream = startSSE(w)
		}
		stream.send("progress", map[string]int{"percent": percent})
	})
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		if stream == nil {
			knowledgeReply(w, http.StatusOK, nil, err)
			return
		}
		message := err.Error()
		if errors.Is(err, context.DeadlineExceeded) {
			message = "向量模型下载超时，请重试"
		}
		stream.send("error", map[string]string{"error": message})
		return
	}
	if stream == nil {
		stream = startSSE(w)
	}
	stream.done()
}

func (s *Controller) knowledgeSaveBase(w http.ResponseWriter, r *http.Request) {
	var input model.KnowledgeBaseInput
	if readKnowledgeRequest(w, r, &input) {
		base, err := s.knowledge.SaveBase(r.PathValue("baseID"), input)
		knowledgeReply(w, http.StatusOK, base, err)
	}
}

func (s *Controller) knowledgeDeleteBase(w http.ResponseWriter, r *http.Request) {
	knowledgeReply(w, http.StatusOK, true, s.knowledge.DeleteBase(r.PathValue("baseID")))
}

func (s *Controller) knowledgeDocuments(w http.ResponseWriter, r *http.Request) {
	docs, err := s.knowledge.Documents(r.PathValue("baseID"))
	knowledgeReply(w, http.StatusOK, docs, err)
}

func (s *Controller) knowledgeDeleteDocument(w http.ResponseWriter, r *http.Request) {
	knowledgeReply(w, http.StatusOK, true, s.knowledge.DeleteDocument(r.PathValue("baseID"), r.PathValue("docID")))
}

func (s *Controller) knowledgeUpload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, knowledge.MaxDocumentBytes+knowledge.MaxTextRunes*4+(64<<10))
	if err := r.ParseMultipartForm(512 << 10); err != nil {
		writeFail(w, http.StatusBadRequest, "无法读取上传文件，单个文件最大为 30 MB")
		return
	}
	defer r.MultipartForm.RemoveAll()
	file, header, err := r.FormFile("file")
	if err != nil {
		writeFail(w, http.StatusBadRequest, "请选择要上传的文档")
		return
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, knowledge.MaxDocumentBytes+1))
	if err != nil || len(raw) > knowledge.MaxDocumentBytes {
		writeFail(w, http.StatusBadRequest, "无法读取上传文件，单个文件最大为 30 MB")
		return
	}
	var text string
	switch strings.ToLower(filepath.Ext(header.Filename)) {
	case ".pdf", ".docx", ".xlsx":
		text = r.FormValue("text")
	case ".txt", ".md", ".markdown", ".csv", ".json", ".html", ".htm", ".xml", ".yml", ".yaml", ".log", ".rst", ".tsv":
		text = string(raw)
		if !utf8.Valid(raw) {
			decoded, err := simplifiedchinese.GB18030.NewDecoder().Bytes(raw)
			if err == nil {
				text = string(decoded)
			}
		}
		text = strings.TrimPrefix(text, "\uFEFF")
	default:
		writeFail(w, http.StatusBadRequest, "不支持的文档格式")
		return
	}
	doc, err := s.knowledge.AddDocument(r.PathValue("baseID"), header.Filename, raw, text)
	knowledgeReply(w, http.StatusCreated, doc, err)
}

func (s *Controller) knowledgePreview(w http.ResponseWriter, r *http.Request) {
	_, data, err := s.knowledge.ReadDocument(r.PathValue("baseID"), r.PathValue("docID"), false)
	knowledgeReply(w, http.StatusOK, string(data), err)
}

func (s *Controller) knowledgeOriginal(w http.ResponseWriter, r *http.Request) {
	doc, data, err := s.knowledge.ReadDocument(r.PathValue("baseID"), r.PathValue("docID"), true)
	if err != nil {
		knowledgeReply(w, http.StatusOK, nil, err)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": doc.Name}))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}

func (s *Controller) knowledgeReindex(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Minute)
	defer cancel()
	doc, err := s.knowledge.Reindex(ctx, r.PathValue("baseID"), r.PathValue("docID"))
	knowledgeReply(w, http.StatusOK, doc, err)
}

func (s *Controller) knowledgeSearch(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Query string `json:"query"`
	}
	if readKnowledgeRequest(w, r, &input) {
		hits, err := s.knowledge.Search(r.Context(), []string{r.PathValue("baseID")}, input.Query)
		if err != nil {
			var failure *knowledge.Failure
			if !errors.As(err, &failure) {
				writeFail(w, http.StatusBadGateway, "检索失败，请检查向量模型或重新索引文档")
				return
			}
		}
		knowledgeReply(w, http.StatusOK, hits, err)
	}
}

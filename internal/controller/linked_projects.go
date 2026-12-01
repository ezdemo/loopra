package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/ezdemo/looprax/internal/infrastructure/shellenv"
	"github.com/ezdemo/looprax/internal/service/projectlinks"
)

type linkedProject = projectlinks.Project

func (s *Controller) linkedProjects(hash string, requested []string) ([]linkedProject, error) {
	return projectlinks.New(s.home, &s.state.files).Resolve(hash, requested)
}

func projectRoots(projects []linkedProject) []string {
	roots := make([]string, 0, len(projects))
	for _, project := range projects {
		roots = append(roots, project.Path)
	}
	return roots
}

func projectEnvironment(workspace string, projects []linkedProject) string {
	var text strings.Builder
	fmt.Fprintf(&text, "\n\n[项目工作区]\n主项目根目录: %s\n相对路径与默认命令工作目录均以主项目为准。\n", workspace)
	for _, project := range projects {
		fmt.Fprintf(&text, "副项目: %s\n根目录: %s\n", project.Name, project.Path)
	}
	if len(projects) > 0 {
		text.WriteString("访问副项目时使用其绝对路径；在副项目执行命令时显式指定工作目录。")
	}
	text.WriteString("\n工作区写入限制开启时，write 和 edit 仅允许写入主项目、上述副项目及当前轮临时关联的项目，仍须遵守工具权限与审批规则。")
	return text.String()
}

func temporaryProjectContext(projects []linkedProject) string {
	if len(projects) == 0 {
		return ""
	}
	var text strings.Builder
	text.WriteString("本轮临时关联项目（仅对这条消息所属的轮次生效）：\n")
	for _, project := range projects {
		fmt.Fprintf(&text, "副项目: %s\n根目录: %s\n", project.Name, project.Path)
	}
	text.WriteString("访问副项目时使用其绝对路径；在副项目执行命令时显式指定工作目录。")
	return text.String()
}

func prependUserContext(message, context string) string {
	if previous, body, ok := splitLeadingUserContext(message); ok {
		context += "\n\n" + previous
		message = body
	}
	// 和输入框使用相同的折叠块格式，路径中的反引号不会提前关闭围栏。
	fenceLength, run := 3, 0
	for _, char := range context {
		if char == '`' {
			run++
			fenceLength = max(fenceLength, run+1)
		} else {
			run = 0
		}
	}
	fence := strings.Repeat("`", fenceLength)
	return fence + "折叠块\n" + context + "\n" + fence + "\n\n" + message
}

func splitLeadingUserContext(message string) (context, body string, ok bool) {
	opening, rest, _ := strings.Cut(message, "\n")
	label := strings.TrimLeft(opening, "`")
	fence := opening[:len(opening)-len(label)]
	if len(fence) < 3 || strings.TrimRight(label, " \t\r") != "折叠块" {
		return "", message, false
	}
	context, tail, found := strings.Cut(rest, "\n"+fence)
	closing, body, _ := strings.Cut(tail, "\n")
	if !found || strings.Trim(closing, " \t\r") != "" {
		return "", message, false
	}
	return strings.TrimSuffix(context, "\r"), strings.TrimLeft(body, "\r\n"), true
}

func workspaceEnvironment(workspace string, projects []linkedProject) string {
	return shellenv.Instruction(workspace) + projectEnvironment(workspace, projects)
}

func (s *Controller) workspaceLinksController(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	var body struct {
		Hashes []string `json:"linkedProjectHashes"`
		Paths  []string `json:"linkedProjectPaths"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil || (body.Hashes == nil && body.Paths == nil) {
		writeFail(w, http.StatusBadRequest, "缺少 linkedProjectHashes 或 linkedProjectPaths 列表")
		return
	}
	if err := projectlinks.New(s.home, &s.state.files).Save(hash, body.Hashes, body.Paths); err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, projectlinks.ErrStorage) {
			status = http.StatusInternalServerError
		}
		writeFail(w, status, err.Error())
		return
	}
	for _, project := range s.projectList() {
		if project["hash"] == hash {
			writeOK(w, http.StatusOK, project)
			return
		}
	}
	writeFail(w, http.StatusBadRequest, "项目不存在")
}

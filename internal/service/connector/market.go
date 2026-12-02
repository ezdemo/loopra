package connector

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const marketURL = "https://cloud.tencent.com/developer/api/mcp"
const marketSite = "https://cloud.tencent.com/developer/mcp"

// 分类沿用 SolonCode 的腾讯云广场分类快照，条目通过源站实时查询。
var marketCategories = []Category{
	{ID: "100", Name: "腾讯产品MCP"}, {ID: "106", Name: "搜索与信息检索"},
	{ID: "105", Name: "数据库与文件"}, {ID: "107", Name: "支付与交易"},
	{ID: "108", Name: "位置服务"}, {ID: "109", Name: "社交媒体"},
	{ID: "110", Name: "设计与创意"}, {ID: "111", Name: "文档工具"},
	{ID: "104", Name: "浏览器自动化"}, {ID: "112", Name: "内容抓取"},
	{ID: "101", Name: "开发者工具"}, {ID: "113", Name: "其他"},
}

type MarketItem struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	IconURL     string `json:"iconUrl,omitempty"`
	DocsURL     string `json:"docsUrl"`
}

type MarketPage struct {
	Source     Source       `json:"source"`
	Categories []Category   `json:"categories"`
	Items      []MarketItem `json:"items"`
	NextPage   int          `json:"nextPage,omitempty"`
}

type MarketConfig struct {
	Name string `json:"name"`
	Transport
}

type MarketDetail struct {
	MarketItem
	Configs []MarketConfig `json:"configs"`
	Params  []marketParam  `json:"params"`
}

type marketParam struct {
	Name        string `json:"fieldName"`
	Description string `json:"placeholder"`
	Required    bool   `json:"required"`
	Header      bool   `json:"isHeader"`
	Default     string `json:"defaultValue"`
	Visible     *bool  `json:"userVisible"`
}

type tencentItem struct {
	ID          json.Number   `json:"mcpId"`
	Name        string        `json:"mcpName"`
	Title       string        `json:"title"`
	Description string        `json:"abstract"`
	IconURL     string        `json:"iconUrl"`
	Readme      string        `json:"readme"`
	RawReadme   string        `json:"rawReadme"`
	Params      []marketParam `json:"mcpParams"`
}

func (item tencentItem) view() MarketItem {
	name := strings.TrimSpace(item.Title)
	if name == "" {
		name = item.Name
	}
	return MarketItem{ID: item.ID.String(), Name: name, Description: item.Description,
		IconURL: safeMarketURL(item.IconURL), DocsURL: marketSite + "/server/" + item.ID.String()}
}

func safeMarketURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	return raw
}

// MarketList 使用与 SolonCode 默认源相同的搜索接口，源站每页固定 30 条。
func (s *Service) MarketList(ctx context.Context, keyword, category string, page int) (MarketPage, error) {
	if page < 1 || page > 10000 {
		return MarketPage{}, fmt.Errorf("页码无效")
	}
	body := map[string]any{"keyword": keyword, "page": page}
	if category != "" && category != "all" {
		id, err := strconv.Atoi(category)
		if err != nil || id <= 0 {
			return MarketPage{}, fmt.Errorf("分类无效")
		}
		body["categoryId"] = id
	}
	var result struct {
		Items []tencentItem `json:"list"`
		Total *int          `json:"total"`
	}
	if err := s.marketPost(ctx, "/list-by-search", body, &result); err != nil {
		return MarketPage{}, err
	}
	if result.Items == nil {
		return MarketPage{}, fmt.Errorf("连接器源返回了无效目录")
	}
	out := MarketPage{Source: Source{ID: "tencent", Name: "腾讯云 MCP 广场", URL: marketSite},
		Categories: append([]Category(nil), marketCategories...), Items: []MarketItem{}}
	for _, item := range result.Items {
		if item.ID != "" {
			out.Items = append(out.Items, item.view())
		}
	}
	if len(result.Items) == 30 && (result.Total == nil || *result.Total <= 0 || page*30 < *result.Total) {
		out.NextPage = page + 1
	}
	return out, nil
}

func (s *Service) MarketDetail(ctx context.Context, id string) (MarketDetail, error) {
	numericID, err := strconv.Atoi(id)
	if err != nil || numericID <= 0 {
		return MarketDetail{}, fmt.Errorf("连接器 ID 无效")
	}
	var item tencentItem
	if err := s.marketPost(ctx, "/detail", map[string]any{"mcpId": numericID}, &item); err != nil {
		return MarketDetail{}, err
	}
	if item.ID.String() != id {
		return MarketDetail{}, fmt.Errorf("连接器不存在")
	}
	readme := item.RawReadme
	if readme == "" {
		readme = item.Readme
	}
	configs := marketConfigs(readme)
	params := []marketParam{}
	for _, param := range item.Params {
		if param.Name == "" || (param.Visible != nil && !*param.Visible) {
			continue
		}
		params = append(params, param)
		for i := range configs {
			values := configs[i].Env
			if configs[i].URL != "" {
				if !param.Header {
					continue
				}
				values = configs[i].Headers
			}
			if _, exists := values[param.Name]; !exists {
				values[param.Name] = param.Default
			}
		}
	}
	return MarketDetail{MarketItem: item.view(), Configs: configs, Params: params}, nil
}

func (s *Service) marketPost(ctx context.Context, path string, body, out any) error {
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, marketURL+path, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Referer", marketSite)
	req.Header.Set("Origin", "https://cloud.tencent.com")
	// 源站会向普通 CLI User-Agent 返回 HTML 验证页，沿用 SolonCode 的请求头。
	req.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36")
	resp, err := s.marketClient.Do(req)
	if err != nil {
		return fmt.Errorf("请求连接器源失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("连接器源返回 HTTP %d", resp.StatusCode)
	}
	data, err = io.ReadAll(io.LimitReader(resp.Body, (4<<20)+1))
	if err != nil {
		return fmt.Errorf("读取连接器源失败: %w", err)
	}
	if len(data) > 4<<20 {
		return fmt.Errorf("连接器源响应超过大小限制")
	}
	if err := json.Unmarshal(data, out); err != nil {
		return fmt.Errorf("连接器源返回了无效数据，请稍后重试")
	}
	return nil
}

var marketCodeBlock = regexp.MustCompile("(?s)```[^\\n`]*\\n(.*?)```|<pre[^>]*>(.*?)</pre>")
var marketHTMLTag = regexp.MustCompile(`<[^>]*>`)
var marketName = regexp.MustCompile(`[^a-zA-Z0-9_-]+`)

// 仅导入文档明确提供的 MCP JSON 配置，安装命令由用户确认后再运行。
func marketConfigs(readme string) []MarketConfig {
	out := []MarketConfig{}
	seen := map[string]bool{}
	for _, match := range marketCodeBlock.FindAllStringSubmatch(readme, -1) {
		block := match[1]
		if block == "" {
			block = html.UnescapeString(marketHTMLTag.ReplaceAllString(match[2], ""))
		}
		block = stripMarketComments(block)
		start, end := strings.Index(block, "{"), strings.LastIndex(block, "}")
		if start < 0 || end <= start {
			continue
		}
		var root struct {
			Servers map[string]Transport `json:"mcpServers"`
		}
		if json.Unmarshal([]byte(block[start:end+1]), &root) != nil {
			continue
		}
		keys := make([]string, 0, len(root.Servers))
		for key := range root.Servers {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			transport := root.Servers[key]
			switch {
			case transport.URL != "" && transport.Command == "":
				if safeMarketURL(transport.URL) == "" {
					continue
				}
				switch transport.Type {
				case "", "http", "streamable-http", "streamable_http":
					transport.Type = "streamable"
				case "sse", "streamable":
				default:
					continue
				}
			case transport.Command != "" && transport.URL == "":
				if transport.Type != "" && transport.Type != "stdio" {
					continue
				}
				transport.Type = "stdio"
			default:
				continue
			}
			if transport.Env == nil {
				transport.Env = map[string]string{}
			}
			if transport.Headers == nil {
				transport.Headers = map[string]string{}
			}
			name := strings.Trim(marketName.ReplaceAllString(key, "-"), "-")
			encoded, _ := json.Marshal(transport)
			if name == "" || seen[string(encoded)] {
				continue
			}
			seen[string(encoded)] = true
			out = append(out, MarketConfig{Name: name, Transport: transport})
		}
	}
	return out
}

// 保留字符串内的 URL、转义引号与注释符，接受源站 README 常见的 JSONC 示例。
func stripMarketComments(input string) string {
	var out strings.Builder
	inString := false
	for i := 0; i < len(input); i++ {
		c := input[i]
		if inString {
			out.WriteByte(c)
			if c == '\\' && i+1 < len(input) {
				i++
				out.WriteByte(input[i])
			} else if c == '"' {
				inString = false
			}
			continue
		}
		if c == '"' {
			inString = true
		} else if c == '/' && i+1 < len(input) {
			switch input[i+1] {
			case '/':
				for i+1 < len(input) && input[i+1] != '\n' {
					i++
				}
				continue
			case '*':
				i += 2
				for i+1 < len(input) && input[i:i+2] != "*/" {
					i++
				}
				i++
				out.WriteByte(' ')
				continue
			}
		}
		out.WriteByte(c)
	}
	return out.String()
}

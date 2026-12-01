package controller

import (
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/ezdemo/looprax/internal/infrastructure/logging"
	"github.com/ezdemo/looprax/internal/service/connector"
)

type acpConnectorRelay struct {
	mu        sync.Mutex
	server    *http.Server
	mux       *http.ServeMux
	baseURL   string
	closed    bool
	endpoints map[string]*acpConnectorEndpoint
}

type acpConnectorEndpoint struct {
	server *mcp.Server
	token  string
}

func (r *acpConnectorRelay) definition(root *Controller, agent, id string) (map[string]any, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return nil, http.ErrServerClosed
	}
	if r.server == nil {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, err
		}
		r.endpoints = map[string]*acpConnectorEndpoint{}
		r.baseURL = "http://" + listener.Addr().String()
		mux := http.NewServeMux()
		server := &http.Server{Handler: http.NewCrossOriginProtection().Handler(mux), ReadHeaderTimeout: 5 * time.Second}
		r.server = server
		go func() {
			if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
				logging.Warnf("acp", "serve connector relay: %v", err)
			}
		}()
		r.mux = mux
	}
	path := "/" + url.PathEscape(agent) + "/" + url.PathEscape(id)
	endpoint := r.endpoints[path]
	if endpoint == nil {
		endpoint = &acpConnectorEndpoint{server: root.connectors.NewMCPRelay(id), token: rand.Text()}
		r.endpoints[path] = endpoint
		getServer := func(*http.Request) *mcp.Server { return endpoint.server }
		authenticated := func(handler http.Handler) http.HandlerFunc {
			return func(w http.ResponseWriter, req *http.Request) {
				if subtle.ConstantTimeCompare([]byte(req.Header.Get("Authorization")), []byte("Bearer "+endpoint.token)) != 1 {
					http.Error(w, "Unauthorized", http.StatusUnauthorized)
					return
				}
				if !root.engineMcpPreferences().Agents[agent][id] || root.connectors.View(id).Status != connector.StatusConnected {
					http.Error(w, "Connector unavailable", http.StatusForbidden)
					return
				}
				handler.ServeHTTP(w, req)
			}
		}
		r.mux.Handle("/http"+path, authenticated(mcp.NewStreamableHTTPHandler(getServer, &mcp.StreamableHTTPOptions{SessionTimeout: 30 * time.Minute})))
		r.mux.Handle("/sse"+path, authenticated(mcp.NewSSEHandler(getServer, nil)))
	}
	definition, _ := acpMcpDefinition(id, McpServer{Type: "streamable", URL: r.baseURL + "/http" + path, Headers: map[string]string{"Authorization": "Bearer " + endpoint.token}})
	definition["sseFallbackURL"] = r.baseURL + "/sse" + path
	return definition, nil
}

func (r *acpConnectorRelay) close() error {
	r.mu.Lock()
	r.closed = true
	server, endpoints := r.server, r.endpoints
	r.server, r.endpoints = nil, nil
	r.mu.Unlock()
	if server == nil {
		return nil
	}
	err := server.Close()
	for _, endpoint := range endpoints {
		for session := range endpoint.server.Sessions() {
			err = errors.Join(err, session.Close())
		}
	}
	return err
}

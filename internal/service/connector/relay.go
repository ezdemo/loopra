package connector

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/ezdemo/looprax/internal/infrastructure/logging"
)

type relayConnection struct {
	mu          sync.Mutex
	session     *mcp.ClientSession
	connectedAt int64
}

// NewMCPRelay forwards tool discovery and calls with Loopra's connector credentials.
// Each downstream session owns its upstream connection, including stdio state.
func (s *Service) NewMCPRelay(id string) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{Name: id, Version: "1.0.0"}, &mcp.ServerOptions{
		Capabilities: &mcp.ServerCapabilities{Tools: &mcp.ToolCapabilities{}},
	})
	var connections sync.Map
	server.AddReceivingMiddleware(func(next mcp.MethodHandler) mcp.MethodHandler {
		return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
			if method != "tools/list" && method != "tools/call" {
				return next(ctx, method, req)
			}
			if call, ok := req.(*mcp.CallToolRequest); ok && (call.Params == nil || call.Params.Name == "") {
				return nil, errors.New("missing MCP tool name")
			}
			downstream := req.GetSession().(*mcp.ServerSession)
			value, loaded := connections.LoadOrStore(downstream, &relayConnection{})
			connection := value.(*relayConnection)
			if !loaded {
				go func() {
					_ = downstream.Wait() // The SDK owns downstream termination; wait only to release its upstream.
					connections.Delete(downstream)
					connection.mu.Lock()
					defer connection.mu.Unlock()
					s.closeRelayUpstream(id, connection)
				}()
			}
			upstream, err := s.relayUpstream(ctx, id, connection)
			var result mcp.Result
			if err == nil {
				switch request := req.(type) {
				case *mcp.ListToolsRequest:
					result, err = upstream.ListTools(ctx, request.Params)
				case *mcp.CallToolRequest:
					result, err = upstream.CallTool(ctx, &mcp.CallToolParams{Name: request.Params.Name, Arguments: request.Params.Arguments})
				}
			}
			if err != nil {
				return nil, errors.New(s.Redactor(id)(err.Error()))
			}
			return result, nil
		}
	})
	return server
}

func (s *Service) relayUpstream(ctx context.Context, id string, connection *relayConnection) (*mcp.ClientSession, error) {
	connection.mu.Lock()
	defer connection.mu.Unlock()
	view := s.View(id)
	if connection.session != nil && view.Status == StatusConnected && connection.connectedAt == view.ConnectedAt {
		return connection.session, nil
	}
	s.closeRelayUpstream(id, connection)
	spec, handler, err := s.Runtime(id)
	if err != nil {
		return nil, err
	}
	transport, err := specTransport(spec, handler)
	if err != nil {
		return nil, err
	}
	connectCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	client := mcp.NewClient(&mcp.Implementation{Name: "loopra", Version: "1.0.0"}, nil)
	connection.session, err = client.Connect(connectCtx, transport, nil)
	connection.connectedAt = view.ConnectedAt
	return connection.session, err
}

func (s *Service) closeRelayUpstream(id string, connection *relayConnection) {
	if connection.session == nil {
		return
	}
	if err := connection.session.Close(); err != nil {
		logging.Warnf("connector", "close MCP relay %s: %s", id, s.Redactor(id)(err.Error()))
	}
	connection.session = nil
}

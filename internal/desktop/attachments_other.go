//go:build !linux

package desktop

import "github.com/egoist/mygo"

type Attachments struct{}

func NewAttachments() *Attachments { return &Attachments{} }

func (*Attachments) Attach(*mygo.Window, string) {}

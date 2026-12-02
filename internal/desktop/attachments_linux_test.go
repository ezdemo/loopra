package desktop

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/egoist/mygo"
)

var bindTestAttachments = sync.OnceValue(NewAttachments)

func TestAttachmentBindings(t *testing.T) {
	bindTestAttachments()
	path := filepath.Join(t.TempDir(), "attachments.ts")
	if err := mygo.WriteTypeScript(path); err != nil {
		t.Fatal(err)
	}
	client, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"DesktopAttachments.ReadClipboardImage", "DesktopAttachments.ReadDroppedFiles", "loopra:attachment-drop", "data: string"} {
		if !strings.Contains(string(client), want) {
			t.Errorf("generated IPC client missing %q", want)
		}
	}
}

func TestNativeDropPaths(t *testing.T) {
	got := nativeDropPaths("# URI list\r\nfile:///tmp/a%20b.png\r\nhttps://example.com/ignored\r\nfile://remote/tmp/ignored\r\nfile:///tmp/notes.txt\r\n\x00")
	if want := []string{"/tmp/a b.png", "/tmp/notes.txt"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("paths = %q, want %q", got, want)
	}
}

func TestAttachmentGTKSymbols(t *testing.T) {
	if os.Getenv("LOOPRA_TEST_GTK") != "1" {
		t.Skip("set LOOPRA_TEST_GTK=1 on a machine with WebKitGTK")
	}
	gtkAttachments.once.Do(loadAttachmentGTK)
	if gtkAttachments.err != nil {
		t.Fatal(gtkAttachments.err)
	}
	if gtkAttachments.motion == 0 || gtkAttachments.drop == 0 || gtkAttachments.received == 0 || gtkAttachments.leave == 0 {
		t.Fatal("native callbacks were not installed")
	}
}

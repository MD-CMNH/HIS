package main

import (
	"flag"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows/registry"
)

const (
	title     = "HIS Card Reader"
	exeName   = "HIS-Card-Reader.exe"
	runKey    = `Software\Microsoft\Windows\CurrentVersion\Run`
	uninstKey = `Software\Microsoft\Windows\CurrentVersion\Uninstall\HISCardReader`
	regName   = "HISCardReader"
)

var messageBox = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")

func box(text string, flags uintptr) int {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString(title)
	r, _, _ := messageBox.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags|0x10000) // to the front
	return int(r)
}

const (
	askYesNo = 0x24 // question, yes / no
	info     = 0x40
	failure  = 0x10
	yes      = 6
)

func main() {
	run := flag.Bool("run", false, "run the reader service")
	uninstall := flag.Bool("uninstall", false, "remove from this computer")
	extra := flag.String("origin", "", "one more web address that may read cards (for tests)")
	flag.Parse()
	if *extra != "" {
		origins = append(origins, *extra)
	}
	switch {
	case *run:
		st := NewStore()
		go watch(&winDriver{}, st)
		_ = serve(st, func() { time.Sleep(200 * time.Millisecond); os.Exit(0) }) // port taken: already running
	case *uninstall:
		remove()
	default:
		install()
	}
}

func dir() string { return filepath.Join(os.Getenv("LOCALAPPDATA"), "HIS Card Reader") }

func stopRunning() {
	req, _ := http.NewRequest(http.MethodPost, "http://"+addr+"/quit", nil)
	req.Header.Set("X-HIS-Quit", "1")
	if r, err := (&http.Client{Timeout: 2 * time.Second}).Do(req); err == nil {
		r.Body.Close()
		time.Sleep(time.Second)
	}
}

func install() {
	if box("ติดตั้งโปรแกรมอ่านบัตรประชาชนสำหรับ HIS รุ่น "+version+" ในเครื่องนี้?\n\n"+
		"• เปิดเองทุกครั้งที่เข้า Windows\n• ส่งข้อมูลบัตรให้หน้าเว็บ HIS ของคลินิกเท่านั้น\n• ไม่บันทึกข้อมูลบัตรลงเครื่อง", askYesNo) != yes {
		return
	}
	target := filepath.Join(dir(), exeName)
	if err := doInstall(target); err != nil {
		box("ติดตั้งไม่สำเร็จ\n"+err.Error(), failure)
		return
	}
	box("ติดตั้งเสร็จแล้ว\n\nเปิด HIS หน้าเวชระเบียน กด \"เชื่อมเครื่องอ่านบัตร\" แล้วเสียบบัตรได้เลย", info)
}

func doInstall(target string) error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	stopRunning()
	if !strings.EqualFold(self, target) {
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if err := copyFile(self, target); err != nil {
			return err
		}
	}
	q := `"` + target + `"`
	if err := setKeys(runKey, map[string]string{regName: q + " -run"}); err != nil {
		return err
	}
	if err := setKeys(uninstKey, map[string]string{"DisplayName": title, "DisplayVersion": version,
		"Publisher": "Clinic HIS", "UninstallString": q + " -uninstall"}); err != nil {
		return err
	}
	return exec.Command(target, "-run").Start()
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(to)
	if err != nil {
		return err
	}
	if _, err = io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func setKeys(path string, v map[string]string) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	for n, s := range v {
		if err := k.SetStringValue(n, s); err != nil {
			return err
		}
	}
	return nil
}

func remove() {
	if box("ถอนโปรแกรมอ่านบัตร HIS ออกจากเครื่องนี้?", askYesNo) != yes {
		return
	}
	stopRunning()
	if k, err := registry.OpenKey(registry.CURRENT_USER, runKey, registry.SET_VALUE); err == nil {
		_ = k.DeleteValue(regName)
		k.Close()
	}
	_ = registry.DeleteKey(registry.CURRENT_USER, uninstKey)
	box("ถอนโปรแกรมแล้ว จะไม่เปิดเองอีก\n\nลบไฟล์ที่เหลือได้ที่\n"+dir(), info)
}

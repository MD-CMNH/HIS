package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestWhoMayRead(t *testing.T) {
	st := NewStore()
	st.Set("ready", "A", "", &Card{CID: "1999900000013", First: "ทดสอบ"})
	quits := make(chan bool, 1)
	h := handler(st, func() { quits <- true })
	his := origins[0]
	for _, c := range []struct {
		name, method, host, path, origin string
		code                             int
		data                             bool
	}{
		{"HIS page", "GET", addr, "/v1/state", his, 200, true},
		{"HIS preflight", "OPTIONS", addr, "/v1/state", his, 204, false},
		{"other site", "GET", addr, "/v1/state", "https://evil.example", 403, false},
		{"lookalike site", "GET", addr, "/v1/state", his + ".evil.example", 403, false},
		{"other preflight", "OPTIONS", addr, "/v1/state", "https://evil.example", 403, false},
		{"no origin", "GET", addr, "/v1/state", "", 403, false},
		{"null origin", "GET", addr, "/v1/state", "null", 403, false},
		{"DNS rebinding", "GET", "evil.example:17980", "/v1/state", his, 403, false},
		{"status page", "GET", addr, "/", "", 200, false},
		{"quit from a page", "POST", addr, "/quit", his, 403, false},
		{"quit without header", "POST", addr, "/quit", "", 403, false},
	} {
		r := httptest.NewRequest(c.method, "http://"+c.host+c.path, nil)
		if c.origin != "" {
			r.Header.Set("Origin", c.origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != c.code || strings.Contains(w.Body.String(), "1999900000013") != c.data {
			t.Errorf("%s: %d %s", c.name, w.Code, w.Body)
		}
		if acao := w.Header().Get("Access-Control-Allow-Origin"); (acao != "") != (c.origin == his && c.host == addr) {
			t.Errorf("%s: allow-origin %q", c.name, acao)
		}
	}
	if len(quits) != 0 {
		t.Error("quit ran")
	}
	r := httptest.NewRequest(http.MethodPost, "http://"+addr+"/quit", nil)
	r.Header.Set("X-HIS-Quit", "1")
	h.ServeHTTP(httptest.NewRecorder(), r)
	if !<-quits {
		t.Error("quit")
	}
}

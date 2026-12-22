package main

import (
	"encoding/json"
	"fmt"
	"html"
	"net"
	"net/http"
	"slices"
	"sync"
	"time"
)

const (
	version = "1.0.0"
	addr    = "127.0.0.1:17980" // this computer only
)

// Web pages that may ask for card data. Everything else is refused.
var origins = []string{"https://his-clinic-nu.vercel.app"}

type State struct {
	App     string `json:"app"`
	Version string `json:"version"`
	Status  string `json:"status"` // no_reader, empty, reading, ready, error
	Reader  string `json:"reader"`
	Error   string `json:"error,omitempty"` // not_thai_id, read_failed
	Seq     int64  `json:"seq"`             // new number for each inserted card
	Card    *Card  `json:"card,omitempty"`
}

// Store keeps the inserted card in memory only, until it is taken out.
type Store struct {
	mu sync.Mutex
	s  State
}

func NewStore() *Store {
	return &Store{s: State{App: "his-card-reader", Version: version, Status: "no_reader", Seq: time.Now().UnixMilli()}}
}

func (x *Store) Get() State {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.s
}

func (x *Store) Set(status, reader, errCode string, c *Card) {
	x.mu.Lock()
	defer x.mu.Unlock()
	if status == "reading" {
		x.s.Seq++
	}
	x.s.Status, x.s.Reader, x.s.Error, x.s.Card = status, reader, errCode, c
}

func handler(st *Store, quit func()) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		// a foreign name pointing at 127.0.0.1 must not get in (DNS rebinding)
		if r.Host != addr {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		origin := r.Header.Get("Origin")
		allowed := slices.Contains(origins, origin)
		h.Set("Vary", "Origin")
		if allowed {
			h.Set("Access-Control-Allow-Origin", origin)
		}
		switch {
		case r.Method == http.MethodOptions && allowed:
			h.Set("Access-Control-Allow-Methods", "GET")
			h.Set("Access-Control-Allow-Private-Network", "true")
			h.Set("Access-Control-Allow-Local-Network", "true")
			w.WriteHeader(http.StatusNoContent)
		case r.URL.Path == "/v1/state" && r.Method == http.MethodGet && allowed:
			h.Set("Content-Type", "application/json; charset=utf-8")
			_ = json.NewEncoder(w).Encode(st.Get())
		case r.URL.Path == "/" && r.Method == http.MethodGet && origin == "":
			// for a person checking this computer: no card data here
			s := st.Get()
			reader := s.Reader
			if reader == "" {
				reader = "ไม่พบเครื่องอ่านบัตร"
			}
			h.Set("Content-Type", "text/html; charset=utf-8")
			h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
			fmt.Fprintf(w, "<!doctype html><meta charset=utf-8><title>HIS Card Reader</title><h1>โปรแกรมอ่านบัตร HIS ทำงานอยู่</h1><p>รุ่น %s<p>เครื่องอ่าน: %s<p>สถานะ: %s %s",
				version, html.EscapeString(reader), s.Status, html.EscapeString(s.Error))
		case r.URL.Path == "/quit" && r.Method == http.MethodPost && origin == "" && r.Header.Get("X-HIS-Quit") == "1":
			w.WriteHeader(http.StatusNoContent)
			go quit()
		default:
			http.Error(w, "forbidden", http.StatusForbidden)
		}
	})
}

func serve(st *Store, quit func()) error {
	l, err := net.Listen("tcp4", addr)
	if err != nil {
		return err
	}
	s := &http.Server{Handler: handler(st, quit), ReadHeaderTimeout: 5 * time.Second}
	return s.Serve(l)
}

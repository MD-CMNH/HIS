//go:build !windows

package main

import (
	"encoding/json"
	"flag"
	"log"
	"os"
	"time"
)

// Development only: pretends that a card is inserted while the file exists.
// The file holds the JSON of a Card.
func main() {
	file := flag.String("sim", "card.json", "simulated card")
	extra := flag.String("origin", "http://localhost:5173", "web address that may read cards")
	flag.Parse()
	origins = append(origins, *extra)
	st := NewStore()
	go func() {
		in := false
		for ; ; time.Sleep(200 * time.Millisecond) {
			b, err := os.ReadFile(*file)
			if err != nil {
				in = false
				st.Set("empty", "Simulator", "", nil)
			} else if !in {
				c := &Card{}
				if json.Unmarshal(b, c) == nil {
					in = true
					st.Set("reading", "Simulator", "", nil)
					st.Set("ready", "Simulator", "", c)
				}
			}
		}
	}()
	log.Fatal(serve(st, func() { os.Exit(0) }))
}

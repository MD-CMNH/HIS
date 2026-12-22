package main

import (
	"errors"
	"time"
)

// Slot is one card reader as seen at this moment.
type Slot struct {
	Reader  string
	Present bool
	Key     uint32 // changes when a card is put in again
	ATR     []byte
}

// Driver talks to the readers (Windows smart card service, or a test double).
type Driver interface {
	Slots() []Slot
	// Open connects to the card; done releases it
	Open(reader string) (t Transmitter, atr []byte, done func(ok bool), err error)
}

const tries = 3

// step looks at the readers once and reads a newly inserted card.
func step(d Driver, st *Store, last *Slot) {
	var first, cur *Slot
	slots := d.Slots()
	for i := range slots {
		s := &slots[i]
		if first == nil {
			first = s
		}
		// stay with the reader whose card is being shown
		if s.Present && (cur == nil || s.Reader == last.Reader) {
			cur = s
		}
	}
	if cur == nil {
		*last = Slot{}
		if first == nil {
			st.Set("no_reader", "", "", nil)
		} else {
			st.Set("empty", first.Reader, "", nil)
		}
		return
	}
	if last.Present && last.Reader == cur.Reader && last.Key == cur.Key {
		return
	}
	*last = *cur
	st.Set("reading", cur.Reader, "", nil)
	code := "read_failed"
	for i := 0; i < tries; i++ {
		if i > 0 {
			time.Sleep(300 * time.Millisecond)
		}
		c, err := readOnce(d, cur.Reader)
		if err == nil {
			st.Set("ready", cur.Reader, "", c)
			return
		}
		if errors.Is(err, errNotThaiID) {
			code = "not_thai_id"
		} else {
			code = "read_failed"
		}
	}
	st.Set("error", cur.Reader, code, nil)
}

func readOnce(d Driver, reader string) (*Card, error) {
	t, atr, done, err := d.Open(reader)
	if err != nil {
		return nil, err
	}
	c, err := ReadCard(t, atr)
	done(err == nil)
	return c, err
}

func watch(d Driver, st *Store) {
	var last Slot
	for {
		step(d, st, &last)
		time.Sleep(400 * time.Millisecond)
	}
}

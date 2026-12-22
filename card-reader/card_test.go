package main

import (
	"bytes"
	"errors"
	"testing"
)

// fakeCard answers like the chip: 61xx after a command, data after GET RESPONSE.
type fakeCard struct {
	mem     map[int][]byte
	pending []byte
	p2      byte // GET RESPONSE P2 this card accepts
	direct  bool // T=1 style: data comes straight back
	foreign bool
	fails   int
	log     [][]byte
}

func enc(s string, n int) []byte {
	var b []byte
	for _, r := range s {
		if r >= 0x0E01 {
			b = append(b, byte(r-0x0E00+0xA0))
		} else {
			b = append(b, byte(r))
		}
	}
	return append(b, bytes.Repeat([]byte{' '}, n-len(b))...)
}

func newFake() *fakeCard {
	return &fakeCard{mem: map[int][]byte{
		0x0004: enc("1999900000013", 13), 0x0011: enc("นาง#ทดสอบ##ซ้อมหนึ่ง", 100),
		0x00D9: enc("25230512", 8), 0x00E1: enc("2", 1), 0x016F: enc("25730511", 8),
	}}
}

func (f *fakeCard) Transmit(a []byte) ([]byte, error) {
	f.log = append(f.log, a)
	if f.fails > 0 {
		f.fails--
		return nil, errors.New("card moved")
	}
	switch {
	case a[1] == 0xA4:
		if f.foreign {
			return []byte{0x6A, 0x82}, nil
		}
		return []byte{0x90, 0x00}, nil
	case a[1] == 0xB0:
		d := f.mem[int(a[2])<<8|int(a[3])]
		if f.direct {
			return append(append([]byte{}, d...), 0x90, 0x00), nil
		}
		f.pending = d
		return []byte{0x61, byte(len(d))}, nil
	case a[1] == 0xC0:
		if a[3] != f.p2 {
			return []byte{0x6B, 0x00}, nil
		}
		return append(append([]byte{}, f.pending[:a[4]]...), 0x90, 0x00), nil
	}
	return []byte{0x6D, 0x00}, nil
}

func TestReadCard(t *testing.T) {
	want := Card{CID: "1999900000013", Prefix: "นาง", First: "ทดสอบ", Last: "ซ้อมหนึ่ง", DOB: "1980-05-12", Sex: "F", Expires: "2030-05-11"}
	old := newFake()
	old.p2 = 1
	direct := newFake()
	direct.direct = true
	for name, x := range map[string]struct {
		f   *fakeCard
		atr []byte
	}{"new": {newFake(), []byte{0x3B, 0x78}}, "old": {old, []byte{0x3B, 0x67}}, "t1": {direct, nil}} {
		c, err := ReadCard(x.f, x.atr)
		if err != nil || *c != want {
			t.Errorf("%s: %+v %v", name, c, err)
		}
		// address (0x1579), photo and the rest are never asked for
		for _, a := range x.f.log {
			if a[1] == 0xB0 {
				if _, ok := x.f.mem[int(a[2])<<8|int(a[3])]; !ok {
					t.Errorf("%s: read of an unexpected field % X", name, a)
				}
			}
		}
	}
	bad := newFake()
	bad.foreign = true
	if _, err := ReadCard(bad, nil); !errors.Is(err, errNotThaiID) {
		t.Error("foreign card:", err)
	}
	short := newFake()
	short.mem[0x0011] = enc("นาง#ท", 50)
	if _, err := ReadCard(short, nil); err == nil {
		t.Error("a short name field must not pass")
	}
}

func TestDates(t *testing.T) {
	for in, want := range map[string]struct {
		d string
		y bool
	}{"25000000": {"1957-01-01", true}, "25000600": {"1957-01-01", true}, "99999999": {"", false}, "24631231": {"1920-12-31", false}, "": {"", false}, "25x30512": {"", false}} {
		if d, y := beDate(in); d != want.d || y != want.y {
			t.Errorf("%s: %s %v", in, d, y)
		}
	}
}

type fakeDriver struct {
	slots []Slot
	card  *fakeCard
	opens int
}

func (d *fakeDriver) Slots() []Slot { return d.slots }
func (d *fakeDriver) Open(string) (Transmitter, []byte, func(bool), error) {
	d.opens++
	return d.card, nil, func(bool) {}, nil
}

func TestMonitor(t *testing.T) {
	st, last, d := NewStore(), Slot{}, &fakeDriver{card: newFake()}
	status := func(want string) State {
		t.Helper()
		step(d, st, &last)
		s := st.Get()
		if s.Status != want {
			t.Fatalf("want %s, got %+v", want, s)
		}
		if (s.Card != nil) != (want == "ready") {
			t.Fatalf("card data in state %s", want)
		}
		return s
	}
	status("no_reader")
	d.slots = []Slot{{Reader: "Hello"}, {Reader: "A"}}
	status("empty")
	d.slots[1].Present = true
	d.card.fails = 1 // first try fails, second works
	a := status("ready")
	n := d.opens
	if b := status("ready"); b.Seq != a.Seq || d.opens != n {
		t.Fatal("the same card must be read once")
	}
	d.slots[1].Key = 2 // swapped between two looks
	if b := status("ready"); b.Seq == a.Seq {
		t.Fatal("a swapped card needs a new number")
	}
	d.slots[1].Present = false
	status("empty")
	d.slots[1].Present = true
	d.card.foreign = true
	if s := status("error"); s.Error != "not_thai_id" {
		t.Fatal(s)
	}
	d.slots = nil
	status("no_reader")
}

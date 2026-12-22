package main

import (
	"errors"
	"fmt"
	"strings"
)

// Transmitter sends one APDU to the card and returns the answer with SW1 SW2.
type Transmitter interface {
	Transmit(apdu []byte) ([]byte, error)
}

// Card holds only what the registration form needs. The address, the photo
// and the religion field on the chip are never read.
type Card struct {
	CID         string `json:"cid"`
	Prefix      string `json:"prefix"`
	First       string `json:"first"`
	Middle      string `json:"middle"`
	Last        string `json:"last"`
	DOB         string `json:"dob"` // yyyy-mm-dd, C.E.
	DOBYearOnly bool   `json:"dob_year_only"`
	Sex         string `json:"sex"`     // M, F or "" when unknown
	Expires     string `json:"expires"` // yyyy-mm-dd, "" = lifelong or unknown
}

var errNotThaiID = errors.New("not_thai_id")

var (
	aid     = []byte{0x00, 0xA4, 0x04, 0x00, 0x08, 0xA0, 0x00, 0x00, 0x00, 0x54, 0x48, 0x00, 0x01}
	fCID    = field(0x0004, 13)
	fName   = field(0x0011, 100)
	fDOB    = field(0x00D9, 8)
	fSex    = field(0x00E1, 1)
	fExpire = field(0x016F, 8)
)

func field(offset int, n byte) []byte {
	return []byte{0x80, 0xB0, byte(offset >> 8), byte(offset), 0x02, 0x00, n}
}

// ReadCard reads a Thai national ID card (also the pink card for people
// without Thai nationality, which carries the same applet).
func ReadCard(t Transmitter, atr []byte) (*Card, error) {
	// older cards want P2 = 01 in GET RESPONSE
	p2 := byte(0)
	if len(atr) > 1 && atr[0] == 0x3B && atr[1] == 0x67 {
		p2 = 1
	}
	if _, err := send(t, aid, p2); err != nil {
		var sw swError
		if errors.As(err, &sw) {
			return nil, errNotThaiID
		}
		return nil, err
	}
	get := func(cmd []byte) (string, error) {
		b, err := send(t, cmd, p2)
		if err != nil {
			return "", err
		}
		if want := int(cmd[6]); len(b) != want {
			return "", fmt.Errorf("short answer: %d of %d bytes", len(b), want)
		}
		return strings.TrimSpace(tis620(b)), nil
	}
	var v [5]string
	for i, f := range [][]byte{fCID, fName, fDOB, fSex, fExpire} {
		s, err := get(f)
		if err != nil {
			return nil, err
		}
		v[i] = s
	}
	if len(v[0]) != 13 || !digits(v[0]) {
		return nil, errors.New("bad ID number on the chip")
	}
	c := &Card{CID: v[0], Sex: map[string]string{"1": "M", "2": "F"}[v[3]]}
	n := strings.Split(v[1], "#")
	for i, p := range []*string{&c.Prefix, &c.First, &c.Middle, &c.Last} {
		if i < len(n) {
			*p = strings.Join(strings.Fields(n[i]), " ")
		}
	}
	c.DOB, c.DOBYearOnly = beDate(v[2])
	if d, yearOnly := beDate(v[4]); !yearOnly {
		c.Expires = d
	}
	return c, nil
}

type swError struct{ sw1, sw2 byte }

func (e swError) Error() string { return fmt.Sprintf("card answered %02X%02X", e.sw1, e.sw2) }

func send(t Transmitter, cmd []byte, p2 byte) ([]byte, error) {
	r, err := t.Transmit(cmd)
	var out []byte
	for i := 0; i < 8; i++ {
		if err != nil {
			return nil, err
		}
		if len(r) < 2 {
			return nil, errors.New("empty answer from the card")
		}
		sw1, sw2 := r[len(r)-2], r[len(r)-1]
		out = append(out, r[:len(r)-2]...)
		switch {
		case sw1 == 0x90 && sw2 == 0x00:
			return out, nil
		case sw1 == 0x61 || sw1 == 0x6C: // answer waiting, or wrong length asked
			r, err = t.Transmit([]byte{0x00, 0xC0, 0x00, p2, sw2})
		default:
			return nil, swError{sw1, sw2}
		}
	}
	return nil, errors.New("the card keeps answering")
}

// beDate turns 25230512 (Buddhist era) into 1980-05-12. Unknown month or day
// (00) gives the first of January and yearOnly.
func beDate(s string) (string, bool) {
	if len(s) != 8 || !digits(s) || s[:4] == "9999" || s[:4] == "0000" {
		return "", false
	}
	y := int(s[0]-'0')*1000 + int(s[1]-'0')*100 + int(s[2]-'0')*10 + int(s[3]-'0') - 543
	if y < 1800 || y > 2300 {
		return "", false
	}
	if s[4:6] == "00" || s[6:] == "00" {
		return fmt.Sprintf("%04d-01-01", y), true
	}
	return fmt.Sprintf("%04d-%s-%s", y, s[4:6], s[6:]), false
}

func digits(s string) bool {
	for _, c := range s {
		if c < '0' || c > '9' {
			return false
		}
	}
	return s != ""
}

// tis620 decodes the Thai single-byte text used on the chip.
func tis620(b []byte) string {
	var s strings.Builder
	for _, c := range b {
		switch {
		case c >= 0x20 && c < 0x7F:
			s.WriteByte(c)
		case c >= 0xA1 && c <= 0xDA, c >= 0xDF && c <= 0xFB:
			s.WriteRune(rune(c) - 0xA0 + 0x0E00)
		case c == 0x00 || c == 0xA0:
			s.WriteByte(' ')
		}
	}
	return s.String()
}

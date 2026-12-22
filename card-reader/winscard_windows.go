package main

import (
	"fmt"
	"syscall"
	"unsafe"
)

var (
	winscard     = syscall.NewLazyDLL("winscard.dll")
	pEstablish   = winscard.NewProc("SCardEstablishContext")
	pRelease     = winscard.NewProc("SCardReleaseContext")
	pListReaders = winscard.NewProc("SCardListReadersW")
	pStatus      = winscard.NewProc("SCardGetStatusChangeW")
	pConnect     = winscard.NewProc("SCardConnectW")
	pDisconnect  = winscard.NewProc("SCardDisconnect")
	pTransmit    = winscard.NewProc("SCardTransmit")
)

const (
	scopeUser    = 0
	shareShared  = 2
	protoT0T1    = 3
	leaveCard    = 0
	resetCard    = 1
	statePresent = 0x20
	stateMute    = 0x200
	noReaders    = 0x8010002E
)

type readerState struct {
	reader  *uint16
	user    uintptr
	current uint32
	event   uint32
	atrLen  uint32
	atr     [36]byte
}

type ioRequest struct{ proto, length uint32 }

type winDriver struct {
	ctx uintptr
	ok  bool
}

func scErr(what string, r uintptr) error { return fmt.Errorf("%s: 0x%08X", what, uint32(r)) }

func (d *winDriver) open() bool {
	if d.ok {
		return true
	}
	r, _, _ := pEstablish.Call(scopeUser, 0, 0, uintptr(unsafe.Pointer(&d.ctx)))
	d.ok = uint32(r) == 0
	return d.ok
}

// drop forgets the context: the service stops when the last reader is unplugged
func (d *winDriver) drop() {
	if d.ok {
		pRelease.Call(d.ctx)
	}
	d.ok = false
}

func (d *winDriver) readers() []string {
	if !d.open() {
		return nil
	}
	var n uint32
	r, _, _ := pListReaders.Call(d.ctx, 0, 0, uintptr(unsafe.Pointer(&n)))
	if uint32(r) != 0 || n == 0 {
		if uint32(r) != noReaders {
			d.drop()
		}
		return nil
	}
	buf := make([]uint16, n)
	r, _, _ = pListReaders.Call(d.ctx, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n)))
	if uint32(r) != 0 {
		return nil
	}
	var out []string
	for start, i := 0, 0; i < len(buf); i++ {
		if buf[i] == 0 {
			if i > start {
				out = append(out, syscall.UTF16ToString(buf[start:i]))
			}
			start = i + 1
		}
	}
	return out
}

func (d *winDriver) Slots() []Slot {
	names := d.readers()
	if len(names) == 0 {
		return nil
	}
	rs := make([]readerState, len(names))
	for i, n := range names {
		rs[i].reader, _ = syscall.UTF16PtrFromString(n)
	}
	r, _, _ := pStatus.Call(d.ctx, 0, uintptr(unsafe.Pointer(&rs[0])), uintptr(len(rs)))
	if uint32(r) != 0 {
		d.drop()
		return nil
	}
	out := make([]Slot, len(names))
	for i := range rs {
		s := &rs[i]
		out[i] = Slot{Reader: names[i], Present: s.event&statePresent != 0 && s.event&stateMute == 0,
			Key: s.event >> 16, ATR: append([]byte(nil), s.atr[:min(s.atrLen, 36)]...)}
	}
	return out
}

type winCard struct {
	h     uintptr
	proto uint32
}

func (c winCard) Transmit(apdu []byte) ([]byte, error) {
	req := ioRequest{c.proto, 8}
	out := make([]byte, 258)
	n := uint32(len(out))
	r, _, _ := pTransmit.Call(c.h, uintptr(unsafe.Pointer(&req)), uintptr(unsafe.Pointer(&apdu[0])), uintptr(len(apdu)),
		0, uintptr(unsafe.Pointer(&out[0])), uintptr(unsafe.Pointer(&n)))
	if uint32(r) != 0 {
		return nil, scErr("transmit", r)
	}
	return out[:n], nil
}

func (d *winDriver) Open(reader string) (Transmitter, []byte, func(bool), error) {
	name, err := syscall.UTF16PtrFromString(reader)
	if err != nil {
		return nil, nil, nil, err
	}
	var h uintptr
	var proto uint32
	r, _, _ := pConnect.Call(d.ctx, uintptr(unsafe.Pointer(name)), shareShared, protoT0T1,
		uintptr(unsafe.Pointer(&h)), uintptr(unsafe.Pointer(&proto)))
	if uint32(r) != 0 {
		return nil, nil, nil, scErr("connect", r)
	}
	var atr []byte
	for _, s := range d.Slots() {
		if s.Reader == reader {
			atr = s.ATR
		}
	}
	return winCard{h, proto}, atr, func(ok bool) {
		how := uintptr(leaveCard)
		if !ok {
			how = resetCard // next try starts clean
		}
		pDisconnect.Call(h, how)
	}, nil
}

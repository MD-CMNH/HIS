#!/bin/sh
# Tests, then builds the Windows program that the web app offers for download.
# When the version changes, change it in server.go and app/src/lib/cardReader.ts.
set -e
cd "$(dirname "$0")"
go vet . && GOOS=windows go vet . && go test .
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -buildvcs=false -ldflags "-s -w -H=windowsgui" \
  -o ../app/public/card-reader/HIS-Card-Reader.exe .
sha256sum ../app/public/card-reader/HIS-Card-Reader.exe

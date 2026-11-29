NODE ?= node

all: test

test:
	$(NODE) tests/unit.mjs
	$(NODE) tests/parity.mjs
	$(NODE) tests/web.mjs

py-test:
	python3 tools/test_build.py

browser-test:
	$(NODE) tests/browser.mjs

serve:
	python3 -m http.server 8000 --directory docs

.PHONY: all test py-test browser-test serve

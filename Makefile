.PHONY: install build test evaluate bench start docker-run

install:
	npm ci

build:
	npm run build

test:
	npm test

evaluate:
	npm run evaluate

bench:
	npm run bench

start:
	npm run start

run:
	npm ci && npm run build && npm test && npm run evaluate

docker-run:
	docker build -t yubi-bond-engine . && docker run --rm yubi-bond-engine

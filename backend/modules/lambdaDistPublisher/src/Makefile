# Mirrors ../../lambdaDynamo/src/Makefile. Lambda resolves only .js handlers,
# so the TypeScript is compiled before the zip is packed.
package.zip: dist/distPublisher.js package.json package-lock.json node_modules test
	../../../scripts/buildNodeLambdaZip.sh .

dist/distPublisher.js: $(wildcard *.ts) tsconfig.json node_modules
	npm run build

test: dist/distPublisher.js
	node --test dist/*.test.js

node_modules: package.json package-lock.json
	npm ci

.PHONY: test

PUBLISHER=$(shell jq -r .publisher package.json)

all: package

install:
	npm install

login:
	vsce login $(PUBLISHER)

compile:
	npm run compile

package:
	vsce package

publish:
	vsce publish

clean:
	rm -rf *.vsix

.PHONY: all install login compile package publish clean

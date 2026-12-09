UUID := zerotier-manager@gnome-extension.local
DEST := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
FILES := metadata.json extension.js prefs.js stylesheet.css lib icons schemas

.PHONY: install uninstall zip schemas

schemas:
	glib-compile-schemas schemas

install: schemas
	rm -rf "$(DEST)"
	mkdir -p "$(DEST)"
	cp -r $(FILES) "$(DEST)/"
	@echo "Installed. Log out and back in, then run: gnome-extensions enable $(UUID)"

uninstall:
	rm -rf "$(DEST)"

zip:
	./build.sh

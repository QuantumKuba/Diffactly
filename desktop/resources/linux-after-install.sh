#!/bin/bash
# Puts the app and its `diffactly` command-line tool on PATH.
ln -sf '/opt/Diffactly/diffactly-desktop' '/usr/bin/diffactly-desktop'
ln -sf '/opt/Diffactly/resources/bin/diffactly' '/usr/bin/diffactly'
chmod 4755 '/opt/Diffactly/chrome-sandbox' || true
update-desktop-database /usr/share/applications || true

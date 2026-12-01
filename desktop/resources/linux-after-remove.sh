#!/bin/bash
rm -f '/usr/bin/diffactly-desktop'
[ "$(readlink /usr/bin/diffactly)" = '/opt/Diffactly/resources/bin/diffactly' ] && rm -f '/usr/bin/diffactly'
true

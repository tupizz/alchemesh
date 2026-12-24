#!/bin/sh
# Stands in for Blender: copies the file it is told to open to the path it is told to write.
for script; do :; done
from=$(printf '%s' "$script" | sed 's/[^"]*filepath="\([^"]*\)".*/\1/')
to=$(printf '%s' "$script" | sed 's/.*filepath="\([^"]*\)".*/\1/')
cp "$from" "$to"

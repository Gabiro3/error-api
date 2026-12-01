#!/bin/sh
# TODO LV-212: move migrations out of boot
npm run migrate && exec "$@"

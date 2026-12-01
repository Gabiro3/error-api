#!/bin/bash
# Restore the half-migrated v1 -> v2 dataset on the first start of an empty volume.
echo "[seed] restoring logvault half-migrated archive"
mongorestore --gzip --archive=/seed/logvault-half-migrated.archive.gz
echo "[seed] restore complete"

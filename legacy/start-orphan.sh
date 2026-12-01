#!/bin/sh
docker run -d --name logvault-api-legacy -p 3000:80 --label description='legacy v1.4 API (deprecated, read-only)' nginx:1.27-alpine

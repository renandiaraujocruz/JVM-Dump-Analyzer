# Image used by jda-docker.ps1 / jda-docker.sh: Node.js plus the Docker client, so the canvas running in a container
# can start the heap engine (Eclipse MAT) on the Docker of the user's computer, through its socket.
FROM node:22-alpine
RUN apk add --no-cache docker-cli
LABEL jda=1

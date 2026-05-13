@echo off
docker start xtts-server
npm run dev
docker stop xtts-server


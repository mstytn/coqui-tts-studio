# COQUITTS.OS

This application created using vibe coding with google.ai.studio.

Basically it is a front end for coqui-ts docker. 

## Backend installation

Example command is below:

```bash
docker run -d --gpus all \                                      
  -p 0.0.0.0:8024:8020 \
  -v ~/xtts_sesleri:/app/example \
  -e COQUI_TOS_AGREED=1 \
  --name xtts-server \
  daswer123/xtts-api-server:latest
```

- remove `--gpus` flag for cpu,
- use `-p 8020:8020` for port forwarding if you will use loopback address
- or use your own network configuration for docker images.
- `~/xtts_sesleri` is a local folder for storing sample voices (the voices you want to clone), map it accordingly
- use desired name.

## Frontend Installation:

**Prerequisites:**  Node.js
1. Install dependencies:
   `npm install`
2. Run the app:
   `npm run dev`
3. Change the api address according to your needs in `App.tsx` file

## What it does:

Simple interface to create audio from a text part by part **with an audio editor.** You can crop the chunks, remove the chunks or delete the chunks. Wen all done, you can export chunks separately or concatenated.

It is simple yet powerful for me.
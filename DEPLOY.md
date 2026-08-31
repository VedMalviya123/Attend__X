# AttendX public deployment (Render)

This package is prepared as a single Render Web Service: the Express backend serves the frontend from the same origin, so you only need one public URL.

## 1. GitHub
Create a GitHub repository and upload the contents of this `AttendX` folder. Keep the repository **Private** because it contains supplied student face photos and demo credentials. Do not publish those files publicly.

## 2. Render
Create a new Web Service from the GitHub repository. Render can use the included `render.yaml` configuration.

If entering the fields manually:
- Runtime: Node
- Root Directory: `backend`
- Build Command: `npm install`
- Start Command: `npm start`

Set `JWT_SECRET` to a long random secret. The included Render configuration generates one automatically.

## 3. Public URL
After the deployment finishes, Render gives the service an `onrender.com` URL. Open that URL in Chrome and share it with your team/judges.

## Important demo-storage note
The current version uses SQLite and local face-photo files. Render's default filesystem is ephemeral, so database/face-file changes can disappear after a restart/redeploy. The three seeded demo students are recreated when the service starts, but attendance/location changes should be treated as demo data. For a production system, move the database to managed Postgres and face images to durable object storage.

## Demo accounts
Student 266 / abc
Student 233 / def
Student 267 / ghi
Teacher teacher001 / 1234

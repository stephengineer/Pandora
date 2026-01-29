#!/bin/bash

# Exit immediately if a command exits with a non-zero status
set -e

echo "Starting deployment..."

# 1. Pull the latest code
echo "Pulling latest changes from git..."
git pull

# 2. Build the Docker image
echo "Building Docker image..."
sudo docker build -t pandora .

# 3. Stop and remove any container currently occupying port 8000
echo "Checking for containers on port 8000..."
# Find container ID mapped to port 8000
CONTAINER_ON_PORT=$(sudo docker ps -q --filter "publish=8000")

if [ ! -z "$CONTAINER_ON_PORT" ]; then
    echo "Stopping container $CONTAINER_ON_PORT running on port 8000..."
    sudo docker stop $CONTAINER_ON_PORT
    sudo docker rm $CONTAINER_ON_PORT
fi

# 4. Stop and remove the named container 'pandora-app' if it exists (and wasn't just caught above)
# This handles the case where the container might be stopped but still exists with the name
CONTAINER_NAME="pandora-app"
if [ "$(sudo docker ps -aq -f name=^/${CONTAINER_NAME}$)" ]; then
    echo "Removing existing container named $CONTAINER_NAME..."
    sudo docker rm -f $CONTAINER_NAME
fi

# 5. Run the new container
echo "Starting new container..."
# -d: detached mode
# -p 8000:3000: map host port 8000 to container port 3000
# --name: assign a consistent name for easier management

ENV_FILE=""
if [ -f .env.local ]; then
    ENV_FILE=".env.local"
elif [ -f .env ]; then
    ENV_FILE=".env"
fi

if [ ! -z "$ENV_FILE" ]; then
    echo "Loading environment variables from $ENV_FILE..."
    sudo docker run -d -p 8000:3000 --env-file "$ENV_FILE" --name $CONTAINER_NAME pandora
else
    echo "WARNING: No .env or .env.local file found! Starting container without environment variables."
    echo "API features (Gemini, Doubao) may not work."
    sudo docker run -d -p 8000:3000 --name $CONTAINER_NAME pandora
fi

echo "Deployment complete! Application is running on http://localhost:8000"

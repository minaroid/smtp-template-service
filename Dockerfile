FROM node:18-alpine

LABEL maintainer="minaroid"
LABEL description="SMTP Template Service - Email template rendering server"
LABEL version="1.0.0"

WORKDIR /app

# Copy package files
COPY package.json package-lock.json* ./

# Install production dependencies
RUN npm install --production && npm cache clean --force

# Copy application files
COPY server.js ./
COPY public/ ./public/

# Create templates directory (templates should be mounted as volume)
RUN mkdir -p /app/templates

# Create data directory
RUN mkdir -p /app/data

# Expose ports
EXPOSE 3007 2525

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3007/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Run the application
CMD ["node", "server.js"]


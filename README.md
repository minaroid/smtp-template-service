# SMTP Template Service

A standalone Node.js-based SMTP server that receives emails, applies HTML email templates with dynamic placeholders, and optionally forwards rendered emails to a real SMTP server. Includes a web-based email viewer for managing received emails.

This service is designed to be deployed as a Docker image and can be pulled from Docker Hub.

## Features

- **SMTP Server**: Receives emails on port 2525
- **Template Rendering**: Automatically renders HTML email templates based on template ID
- **Multiple Placeholder Formats**: Supports three placeholder formats:
  - `[P_PARAMETER]` - Prefixed format (e.g., `[P_TITLE_EN]`, `[P_USER_NAME_AR]`)
  - `[NAME]` - Simple bracket format (e.g., `[NAME]`, `[USER_NAME]`)
  - `{{name}}` - Curly braces format (e.g., `{{name}}`, `{{userName}}`)
- **Email Storage**: Stores all received emails in SQLite database
- **Email Forwarding**: Optional forwarding to real SMTP server (Gmail, Outlook, etc.)
- **Web UI**: Web-based email viewer at `http://localhost:3007/`
- **Email Management**: View, forward, and delete emails through the web interface

## Architecture

```
┌─────────────┐
│   Email     │
│   Client    │
└──────┬──────┘
       │ SMTP (port 2525)
       ▼
┌─────────────┐
│ SMTP Server │──► Parse Email ──► Extract Template ID & Params
└──────┬──────┘
       │
       ▼
┌─────────────┐     ┌─────────────┐
│   Template  │────►│   Render    │
│   Loader    │     │   Template  │
└─────────────┘     └──────┬──────┘
                           │
                           ▼
                   ┌─────────────┐
                   │ SQLite DB   │
                   │  (Store)    │
                   └──────┬──────┘
                          │
                          ▼
                   ┌─────────────┐
                   │ SMTP Client │────► Real SMTP Server
                   │ (Forward)   │     (Optional)
                   └─────────────┘
```

## Installation

### Prerequisites

- Node.js 18+ (for local development)
- Docker (for containerized deployment)
- SQLite3 (included in Node.js)

### Docker Hub Deployment (Recommended)

#### Pull from Docker Hub

```bash
docker pull minaroid/smtp-template-service:latest
```

#### Run with Docker

```bash
docker run -d \
  --name smtp-template-service \
  -p 3007:3007 \
  -p 2525:2525 \
  -v /path/to/templates:/app/templates:ro \
  -v /path/to/data:/app/data \
  -e PORT=3007 \
  -e SMTP_PORT=2525 \
  -e DB_PATH=/app/data/emails.db \
  -e FORWARD_SMTP_HOST=smtp.gmail.com \
  -e FORWARD_SMTP_PORT=465 \
  -e FORWARD_SMTP_USER=your-email@gmail.com \
  -e FORWARD_SMTP_PASS=your-app-password \
  -e FORWARD_SMTP_SECURE=true \
  minaroid/smtp-template-service:latest
```

#### Using Docker Compose

```yaml
version: "3.9"

services:
  smtp-template-service:
    image: minaroid/smtp-template-service:latest
    container_name: smtp-template-service
    ports:
      - "3007:3007"
      - "2525:2525"
    volumes:
      - ./templates:/app/templates:ro
      - ./data:/app/data
    environment:
      - PORT=3007
      - SMTP_PORT=2525
      - DB_PATH=/app/data/emails.db
      - FORWARD_SMTP_HOST=smtp.gmail.com
      - FORWARD_SMTP_PORT=465
      - FORWARD_SMTP_USER=your-email@gmail.com
      - FORWARD_SMTP_PASS=your-app-password
      - FORWARD_SMTP_SECURE=true
```

### Local Development

1. Clone the repository:

```bash
git clone https://github.com/minaroid/smtp-template-service.git
cd smtp-template-service
```

2. Install dependencies:

```bash
npm install
```

3. Create necessary directories:

```bash
mkdir -p templates data
```

4. Place your HTML email templates in the `templates/` directory:

   - Template files should be named `{TEMPLATE_ID}.html`
   - Example: `welcome-email.html`, `password-reset.html`, `notification.html`

5. Set environment variables (optional):

```bash
# .env file
FORWARD_SMTP_HOST=smtp.gmail.com
FORWARD_SMTP_PORT=465
FORWARD_SMTP_USER=your-email@gmail.com
FORWARD_SMTP_PASS=your-app-password
FORWARD_SMTP_SECURE=true
PORT=3007
SMTP_PORT=2525
DB_PATH=./data/emails.db
```

6. Start the server:

```bash
npm start
```

### Building Docker Image

To build the Docker image locally:

```bash
docker build -t minaroid/smtp-template-service:latest .
```

To push to Docker Hub:

```bash
docker login
docker tag minaroid/smtp-template-service:latest minaroid/smtp-template-service:latest
docker push minaroid/smtp-template-service:latest
```

## Usage

### Sending Emails to the Template Service

Emails sent to the SMTP server (port 2525) should include:

1. **Template ID** - Either in:

   - Subject line: `[TEMPLATE:template-id]`
   - Header: `X-Template-ID: template-id` or `Template-ID: template-id`

2. **Template Parameters** - Either in:
   - Email body as JSON (in the text field)
   - Header: `X-Template-Params` or `Template-Params` (JSON string)
   - HTML comment: `<!--TEMPLATE_PARAMS:{"key":"value"}-->`

### Example Email

```javascript
const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  host: "localhost",
  port: 2525,
  secure: false,
});

await transporter.sendMail({
  from: "sender@example.com",
  to: "recipient@example.com",
  subject: "[TEMPLATE:welcome-email] Welcome to Our Service",
  text: JSON.stringify({
    userName: "John Doe",
    userEmail: "john.doe@example.com",
    companyName: "Acme Corp",
    signupDate: "2024-01-15",
    activationLink: "https://example.com/activate?token=abc123",
    supportEmail: "support@example.com",
  }),
});
```

### Template Placeholder Formats

Templates support three placeholder formats:

#### 1. Prefixed Format: `[P_PARAMETER]`

```html
<strong>Dear [P_USER_NAME]</strong>
<p>Welcome to [P_COMPANY_NAME]</p>
<p>Your activation link: <a href="[P_ACTIVATION_LINK]">Activate Account</a></p>
```

#### 2. Simple Bracket Format: `[NAME]`

```html
<strong>Dear [USER_NAME]</strong>
<p>Welcome to [COMPANY_NAME]</p>
<p>Your activation link: <a href="[ACTIVATION_LINK]">Activate Account</a></p>
```

#### 3. Curly Braces Format: `{{name}}`

```html
<strong>Dear {{userName}}</strong>
<p>Welcome to {{companyName}}</p>
<p>Your activation link: <a href="{{activationLink}}">Activate Account</a></p>
```

**Example Template** (`welcome-email.html`):

```html
<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Welcome Email</title>
  </head>
  <body>
    <h1>Welcome {{userName}}!</h1>
    <p>Thank you for signing up with {{companyName}}.</p>
    <p>Your account was created on {{signupDate}}.</p>
    <p>Please click the link below to activate your account:</p>
    <p><a href="{{activationLink}}">Activate Account</a></p>
    <p>If you have any questions, contact us at {{supportEmail}}.</p>
  </body>
</html>
```

All formats are **case-insensitive**, so `[NAME]`, `[name]`, and `[Name]` will all match a parameter key like `"name"` or `"NAME"`.

## API Endpoints

### Web UI

- **GET /** - Email viewer interface

### Email Management

- **GET /emails** - List all emails

  - Query params: `limit`, `offset`
  - Example: `GET /emails?limit=50&offset=0`

- **GET /emails/:id** - Get email by ID

- **GET /emails/:id/html** - Get email HTML content

- **DELETE /emails/:id** - Delete email

- **POST /emails/:id/forward** - Forward email via SMTP
  - Body: `{ "to": "recipient@example.com", "cc": "...", "bcc": "..." }`

### Health Check

- **GET /health** - Service health status

## Configuration

### Environment Variables

| Variable              | Description              | Default            |
| --------------------- | ------------------------ | ------------------ |
| `PORT`                | HTTP server port         | `3007`             |
| `SMTP_PORT`           | SMTP server port         | `2525`             |
| `DB_PATH`             | SQLite database path     | `./data/emails.db` |
| `FORWARD_SMTP_HOST`   | SMTP host for forwarding | (empty - disabled) |
| `FORWARD_SMTP_PORT`   | SMTP port for forwarding | `587`              |
| `FORWARD_SMTP_USER`   | SMTP username            | (empty)            |
| `FORWARD_SMTP_PASS`   | SMTP password            | (empty)            |
| `FORWARD_SMTP_SECURE` | Use SSL/TLS              | `false`            |

### Template Directory Structure

```
templates/
├── welcome-email.html
├── password-reset.html
├── notification.html
├── order-confirmation.html
└── ...
```

Each template file should be named `{TEMPLATE_ID}.html` where `TEMPLATE_ID` matches the template ID sent in the email.

## Email Flow

1. **Receive**: Email arrives at SMTP server (port 2525)
2. **Parse**: Extract template ID and parameters from email headers/body
3. **Load**: Load corresponding HTML template from `templates/` directory
4. **Render**: Replace placeholders with provided parameters
5. **Store**: Save rendered email to SQLite database
6. **Forward**: Optionally forward to real SMTP server (if configured)

## Web Interface

Access the web interface at `http://localhost:3007/` to:

- View all received emails
- Open emails in a new window
- Forward emails to real email addresses
- Delete emails
- Auto-refresh every 5 seconds

## Database Schema

The SQLite database stores emails in the `emails` table:

```sql
CREATE TABLE emails (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  templateId TEXT,
  params TEXT,
  from_email TEXT,
  to_email TEXT,
  cc TEXT,
  bcc TEXT,
  subject TEXT,
  html TEXT,
  text_content TEXT,
  type TEXT
);
```

## Troubleshooting

### Email not being processed

1. Check SMTP server is running: `curl http://localhost:3007/health`
2. Verify template ID matches template filename
3. Check email includes template ID in subject or header
4. Verify parameters are valid JSON

### Template placeholders not replaced

1. Verify parameter keys match placeholder names
2. Check placeholder format (bracket vs curly braces)
3. Ensure parameters are valid JSON
4. Check template file exists in `templates/` directory

### Forward SMTP not working

1. Verify `FORWARD_SMTP_HOST`, `FORWARD_SMTP_USER`, `FORWARD_SMTP_PASS` are set
2. Check SMTP credentials are correct
3. For Gmail, use App Password instead of regular password
4. Verify port and secure settings match your SMTP provider

## Development

### Project Structure

```
smtp-template-service/
├── server.js          # Main server application
├── package.json       # Dependencies and scripts
├── Dockerfile         # Docker image configuration
├── .dockerignore      # Files to exclude from Docker build
├── .gitignore         # Git ignore rules
├── public/
│   └── index.html     # Web UI frontend
├── templates/         # HTML email templates (mounted at runtime)
│   └── *.html
└── README.md          # This file
```

### Building Docker Image for Docker Hub

1. **Build the image:**

```bash
docker build -t minaroid/smtp-template-service:latest .
```

2. **Tag the image:**

```bash
docker tag minaroid/smtp-template-service:latest minaroid/smtp-template-service:v1.0.0
```

3. **Push to Docker Hub:**

```bash
docker login
docker push minaroid/smtp-template-service:latest
docker push minaroid/smtp-template-service:v1.0.0
```

### Running Tests

Currently no test suite. To manually test:

1. Create a test template file `templates/test-template.html`:

```html
<!DOCTYPE html>
<html>
  <body>
    <h1>Hello {{name}}!</h1>
    <p>This is a test email with value: {{value}}</p>
  </body>
</html>
```

2. Send a test email:

```javascript
const nodemailer = require("nodemailer");
const transporter = nodemailer.createTransport({
  host: "localhost",
  port: 2525,
  secure: false,
});
await transporter.sendMail({
  from: "test@example.com",
  to: "recipient@example.com",
  subject: "[TEMPLATE:test-template] Test Email",
  text: JSON.stringify({ name: "John Doe", value: "Test Value 123" }),
});
```

3. Check email appears in web UI at `http://localhost:3007/`
4. Verify template rendering is correct
5. Test forwarding functionality

### Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## Docker Hub

This image is available on Docker Hub:

```
docker pull minaroid/smtp-template-service:latest
```

## License

[Your License Here]

## Support

For issues or questions:

- Open an issue on [GitHub](https://github.com/minaroid/smtp-template-service/issues)
- Contact: [Your Contact Information]

## Repository

- **GitHub**: https://github.com/minaroid/smtp-template-service
- **Docker Hub**: https://hub.docker.com/r/minaroid/smtp-template-service

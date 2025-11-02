const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const sqlite3 = require("sqlite3").verbose();
const SMTPServer = require("smtp-server").SMTPServer;
const { simpleParser } = require("mailparser");
const nodemailer = require("nodemailer");

const app = express();
const HTTP_PORT = 3007;
const SMTP_PORT = 2525;
const TEMPLATES_DIR = path.join(__dirname, "templates");
const DB_PATH = path.join(__dirname, "data", "emails.db");

// SMTP configuration for receiving emails
const SMTP_HOST = process.env.SMTP_HOST || "";
const SMTP_PORT_FORWARD = process.env.SMTP_PORT_FORWARD || 25;
const SMTP_USER = process.env.SMTP_USER || "";
const SMTP_PASS = process.env.SMTP_PASS || "";

// SMTP configuration for forwarding emails (real SMTP server)
const FORWARD_SMTP_HOST = process.env.FORWARD_SMTP_HOST || "";
const FORWARD_SMTP_PORT = parseInt(process.env.FORWARD_SMTP_PORT || "587");
const FORWARD_SMTP_USER = process.env.FORWARD_SMTP_USER || "";
const FORWARD_SMTP_PASS = process.env.FORWARD_SMTP_PASS || "";
const FORWARD_SMTP_SECURE = process.env.FORWARD_SMTP_SECURE === "true";

// Middleware
app.use(cors());
app.use(express.json());

// Helper function to get list of available templates
function getAvailableTemplates() {
  try {
    const files = fs.readdirSync(TEMPLATES_DIR);
    return files
      .filter((file) => file.endsWith(".html"))
      .map((file) => file.replace(".html", ""));
  } catch (error) {
    return [];
  }
}

// Helper function to load HTML template
function loadTemplate(id) {
  const templatePath = path.join(TEMPLATES_DIR, `${id}.html`);
  try {
    return fs.readFileSync(templatePath, "utf8");
  } catch (error) {
    return null;
  }
}

// Helper function to convert camelCase to P_UPPER_CASE format
// e.g., userNameAr -> P_USER_NAME_AR, titleEn -> P_TITLE_EN
function toPFormat(key) {
  // Remove brackets if present (e.g., "[P_TITLE_EN]" -> "P_TITLE_EN")
  let cleanKey = key.replace(/^\[|\]$/g, "");

  // If already in P_FORMAT, return it
  if (cleanKey.startsWith("P_") && cleanKey.includes("_")) {
    return cleanKey;
  }

  // Convert camelCase to UPPER_SNAKE_CASE with P_ prefix
  const upperSnakeCase = cleanKey
    .replace(/([a-z])([A-Z])/g, "$1_$2") // Insert underscore between lowercase and uppercase
    .toUpperCase(); // Convert to uppercase
  return `P_${upperSnakeCase}`;
}

// Helper function to render template with parameters
// Supports multiple placeholder formats:
// - [P_PARAMETER] format (e.g., [P_TITLE_EN], [P_USER_NAME_AR])
// - [NAME] format (simple bracket format, case-insensitive)
// - {{name}} format (curly braces format, case-insensitive)
// Handles params with keys like "[P_TITLE_EN]", "titleEn", "NAME", "name", etc.
function renderTemplate(template, params) {
  let rendered = template;
  Object.keys(params).forEach((key) => {
    const value = params[key] || "";

    // Clean the key: remove brackets and get base name
    const cleanKey = key.replace(/^\[|\]$/g, "");

    // Get the P_FORMAT version of the key for [P_PARAMETER] format
    // Handles both "[P_TITLE_EN]" -> "P_TITLE_EN" and "titleEn" -> "P_TITLE_EN"
    const pFormat = toPFormat(key);

    // 1. Replace [P_PARAMETER] format in template (e.g., [P_USER_NAME_AR], [P_TITLE_EN])
    const pRegex = new RegExp(
      `\\[${pFormat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`,
      "g"
    );
    rendered = rendered.replace(pRegex, value);

    // 2. Support [NAME] format (simple bracket format, case-insensitive)
    // Get simple key without P_ prefix
    let simpleKey = cleanKey.replace(/^P_/, "");
    // Escape special regex characters
    const escapedSimpleKey = simpleKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // Match [NAME], [name], [Name] (case-insensitive)
    const bracketRegex = new RegExp(`\\[${escapedSimpleKey}\\]`, "gi");
    rendered = rendered.replace(bracketRegex, value);

    // 3. Support {{name}} format (curly braces format, case-insensitive)
    // Use the cleaned key without brackets or P_ prefix
    // Escape special regex characters
    const curlyEscapedKey = simpleKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Match {{name}}, {{NAME}}, {{Name}} (case-insensitive)
    const curlyRegex = new RegExp(`{{\\s*${curlyEscapedKey}\\s*}}`, "gi");
    rendered = rendered.replace(curlyRegex, value);
  });
  return rendered;
}

// Helper function to extract email addresses from mailparser format
// Handles: array, single object, string, or value object format
function extractEmailAddresses(field) {
  if (!field) return "";

  // If it's already a string, return it
  if (typeof field === "string") {
    return field;
  }

  // If it has a text property (common in mailparser)
  if (field.text) {
    return field.text;
  }

  // If it has a value property (nested format)
  if (field.value) {
    const value = field.value;
    // If value is an array
    if (Array.isArray(value)) {
      return value
        .map((item) => item.address || item.name || item)
        .filter(Boolean)
        .join(", ");
    }
    // If value is a single object or string
    if (typeof value === "object" && value.address) {
      return value.address;
    }
    if (typeof value === "string") {
      return value;
    }
  }

  // If it's an array
  if (Array.isArray(field)) {
    return field
      .map((item) => item.address || item.name || item)
      .filter(Boolean)
      .join(", ");
  }

  // If it's a single object with address property
  if (typeof field === "object" && field.address) {
    return field.address;
  }

  // Fallback: try to convert to string
  return String(field);
}

// SQLite database initialization
// Ensure data directory exists
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

// Initialize SQLite database
const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) {
    console.error("Error opening database:", err);
  } else {
    console.log("Connected to SQLite database");
    // Create emails table if it doesn't exist
    db.run(
      `CREATE TABLE IF NOT EXISTS emails (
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
      )`,
      (err) => {
        if (err) {
          console.error("Error creating table:", err);
        } else {
          console.log("Emails table ready");
        }
      }
    );
  }
});

// Store email in SQLite
function storeEmail(emailData) {
  return new Promise((resolve, reject) => {
    const email = {
      id: Date.now().toString(36) + Math.random().toString(36).substr(2),
      timestamp: new Date().toISOString(),
      ...emailData,
    };

    db.run(
      `INSERT INTO emails (
        id, timestamp, templateId, params, from_email, to_email, cc, bcc, 
        subject, html, text_content, type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        email.id,
        email.timestamp,
        email.templateId || null,
        email.params ? JSON.stringify(email.params) : null,
        email.from || null,
        email.to || null,
        email.cc || null,
        email.bcc || null,
        email.subject || null,
        email.html || null,
        email.text || null,
        email.type || "standard",
      ],
      function (err) {
        if (err) {
          console.error("Error storing email:", err);
          reject(err);
        } else {
          resolve(email);
        }
      }
    );
  });
}

// Get all emails from SQLite
function getAllEmails(limit = 50, offset = 0) {
  return new Promise((resolve, reject) => {
    db.all(
      `SELECT * FROM emails ORDER BY timestamp DESC LIMIT ? OFFSET ?`,
      [limit, offset],
      (err, rows) => {
        if (err) {
          reject(err);
        } else {
          const emails = rows.map((row) => ({
            id: row.id,
            timestamp: row.timestamp,
            from: row.from_email,
            to: row.to_email,
            cc: row.cc,
            bcc: row.bcc,
            subject: row.subject,
            templateId: row.templateId || null,
            type: row.type,
          }));
          resolve(emails);
        }
      }
    );
  });
}

// Get total count of emails
function getEmailCount() {
  return new Promise((resolve, reject) => {
    db.get(`SELECT COUNT(*) as count FROM emails`, [], (err, row) => {
      if (err) {
        reject(err);
      } else {
        resolve(row ? row.count : 0);
      }
    });
  });
}

// Get email by ID from SQLite
function getEmailById(id) {
  return new Promise((resolve, reject) => {
    db.get(`SELECT * FROM emails WHERE id = ?`, [id], (err, row) => {
      if (err) {
        reject(err);
      } else if (!row) {
        resolve(null);
      } else {
        const email = {
          id: row.id,
          timestamp: row.timestamp,
          templateId: row.templateId || null,
          params: row.params ? JSON.parse(row.params) : {},
          from: row.from_email,
          to: row.to_email,
          cc: row.cc,
          bcc: row.bcc,
          subject: row.subject,
          html: row.html,
          text: row.text_content,
          type: row.type,
        };
        resolve(email);
      }
    });
  });
}

// Create SMTP transporter for forwarding emails (only if SMTP_HOST is set)
let transporter = null;
if (SMTP_HOST) {
  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT_FORWARD,
    secure: false,
    auth:
      SMTP_USER && SMTP_PASS
        ? {
            user: SMTP_USER,
            pass: SMTP_PASS,
          }
        : undefined,
    tls: {
      rejectUnauthorized: false,
    },
  });
}

// Create SMTP transporter for forwarding emails to real SMTP server
let forwardTransporter = null;
if (FORWARD_SMTP_HOST && FORWARD_SMTP_USER && FORWARD_SMTP_PASS) {
  forwardTransporter = nodemailer.createTransport({
    host: FORWARD_SMTP_HOST,
    port: FORWARD_SMTP_PORT,
    secure: FORWARD_SMTP_SECURE, // true for 465, false for other ports
    auth: {
      user: FORWARD_SMTP_USER,
      pass: FORWARD_SMTP_PASS,
    },
    tls: {
      rejectUnauthorized: false,
    },
  });
  console.log(
    `Forward SMTP configured: ${FORWARD_SMTP_HOST}:${FORWARD_SMTP_PORT}`
  );
} else {
  console.log(
    "Forward SMTP not configured (set FORWARD_SMTP_HOST, FORWARD_SMTP_USER, FORWARD_SMTP_PASS)"
  );
}

// Create SMTP server
const smtpServer = new SMTPServer({
  logger: false,
  disabledCommands: ["AUTH"],
  onData(stream, session, callback) {
    simpleParser(stream, {}, async (err, parsed) => {
      if (err) {
        console.error("Error parsing email:", err);
        return callback(err);
      }

      // Extract template ID - matches send-email.js format: [TEMPLATE:template-id] in subject
      // Priority: Subject (send-email.js format) -> Header (alternative)
      const subject = parsed.subject || "";
      const templateId =
        (subject.match(/\[TEMPLATE:([^\]]+)\]/) || [])[1] ||
        parsed.headers.get("x-template-id") ||
        parsed.headers.get("template-id");

      // Extract parameters - matches send-email.js format: JSON.stringify(params) in text field
      // Priority: Text body (send-email.js format) -> Header -> HTML comment
      let params = {};
      let paramsSource = null;
      try {
        // Method 1: From text body (send-email.js sends params as JSON.stringify in text field)
        if (parsed.text) {
          try {
            params = JSON.parse(parsed.text);
            paramsSource = "text";
            console.log(
              `[DEBUG] Extracted params from text body:`,
              Object.keys(params)
            );
          } catch (textError) {
            // Text is not JSON, try other methods
            const paramsHeader =
              parsed.headers.get("x-template-params") ||
              parsed.headers.get("template-params");
            if (paramsHeader) {
              // Method 2: From header
              params = JSON.parse(paramsHeader);
              paramsSource = "header";
            } else if (
              parsed.html &&
              parsed.html.includes("<!--TEMPLATE_PARAMS:")
            ) {
              // Method 3: From HTML comment
              const match = parsed.html.match(/<!--TEMPLATE_PARAMS:(.+?)-->/);
              if (match) {
                params = JSON.parse(match[1]);
                paramsSource = "html-comment";
              }
            }
          }
        } else {
          // No text body, try header
          const paramsHeader =
            parsed.headers.get("x-template-params") ||
            parsed.headers.get("template-params");
          if (paramsHeader) {
            params = JSON.parse(paramsHeader);
            paramsSource = "header";
          } else if (
            parsed.html &&
            parsed.html.includes("<!--TEMPLATE_PARAMS:")
          ) {
            // Fallback to HTML comment
            const match = parsed.html.match(/<!--TEMPLATE_PARAMS:(.+?)-->/);
            if (match) {
              params = JSON.parse(match[1]);
              paramsSource = "html-comment";
            }
          }
        }
      } catch (e) {
        console.warn("Could not parse template parameters:", e.message);
      }

      console.log(`[DEBUG] Template ID: ${templateId}`);
      console.log(
        `[DEBUG] Params extracted: ${
          paramsSource ? `from ${paramsSource}` : "none"
        }`
      );
      console.log(`[DEBUG] Params keys: ${Object.keys(params).join(", ")}`);

      // If template ID is found, render the template
      if (templateId && loadTemplate(templateId)) {
        const template = loadTemplate(templateId);
        console.log(
          `[DEBUG] Template loaded: ${templateId} (${template.length} chars)`
        );

        // Render the template with parameters
        const renderedHtml = renderTemplate(template, params);
        console.log(`[DEBUG] Template rendered (${renderedHtml.length} chars)`);

        // Use subject from email, removing [TEMPLATE:template-id] prefix
        const renderedSubject =
          subject.replace(`[TEMPLATE:${templateId}]`, "").trim() || subject;

        // Prepare email options - don't store raw JSON text when we have rendered HTML
        const mailOptions = {
          from: extractEmailAddresses(parsed.from) || "noreply@tdra.gov.ae",
          to: extractEmailAddresses(parsed.to) || "",
          cc: parsed.cc ? extractEmailAddresses(parsed.cc) : undefined,
          bcc: parsed.bcc ? extractEmailAddresses(parsed.bcc) : undefined,
          subject: renderedSubject,
          html: renderedHtml,
          text: undefined, // Don't store raw JSON text when template is rendered
        };

        // Store email for viewing
        try {
          const storedEmail = await storeEmail({
            templateId,
            params,
            from: mailOptions.from,
            to: mailOptions.to,
            cc: mailOptions.cc,
            bcc: mailOptions.bcc,
            subject: mailOptions.subject,
            html: mailOptions.html,
            text: mailOptions.text,
            type: "template",
          });

          // Forward to SMTP server if configured, otherwise just log
          if (transporter) {
            transporter.sendMail(mailOptions, (error, info) => {
              if (error) {
                console.error("Error sending email:", error);
                return callback(error);
              }
              console.log(
                `Email sent via template ${templateId} to ${mailOptions.to} (ID: ${storedEmail.id})`
              );
              callback();
            });
          } else {
            console.log(
              `[TEMPLATE EMAIL] Template: ${templateId} (ID: ${storedEmail.id})`
            );
            console.log(`  To: ${mailOptions.to}`);
            console.log(`  Subject: ${mailOptions.subject}`);
            console.log(
              `  View at: http://localhost:${HTTP_PORT}/emails/${storedEmail.id}`
            );
            callback();
          }
        } catch (storeError) {
          console.error("Error storing email:", storeError);
          // Continue anyway
          callback();
        }
      } else {
        // No template ID found, forward email as-is or log
        const mailOptions = {
          from: extractEmailAddresses(parsed.from) || "noreply@tdra.gov.ae",
          to: extractEmailAddresses(parsed.to) || "",
          cc: parsed.cc ? extractEmailAddresses(parsed.cc) : undefined,
          bcc: parsed.bcc ? extractEmailAddresses(parsed.bcc) : undefined,
          subject: subject,
          html: parsed.html || undefined,
          text: parsed.text || undefined,
        };

        // Store email for viewing
        try {
          const storedEmail = await storeEmail({
            from: mailOptions.from,
            to: mailOptions.to,
            cc: mailOptions.cc,
            bcc: mailOptions.bcc,
            subject: mailOptions.subject,
            html: mailOptions.html,
            text: mailOptions.text,
            type: "standard",
          });

          if (transporter) {
            transporter.sendMail(mailOptions, (error, info) => {
              if (error) {
                console.error("Error sending email:", error);
                return callback(error);
              }
              console.log(
                `Email forwarded to ${mailOptions.to} (ID: ${storedEmail.id})`
              );
              callback();
            });
          } else {
            console.log(
              `[STANDARD EMAIL] No template ID found (ID: ${storedEmail.id})`
            );
            console.log(`  To: ${mailOptions.to}`);
            console.log(`  Subject: ${mailOptions.subject}`);
            console.log(
              `  View at: http://localhost:${HTTP_PORT}/emails/${storedEmail.id}`
            );
            callback();
          }
        } catch (storeError) {
          console.error("Error storing email:", storeError);
          // Continue anyway
          callback();
        }
      }
    });
  },
  onAuth(auth, session, callback) {
    // Allow authentication (optional)
    callback(null, { user: auth.username });
  },
});

// Routes

// Email viewing routes
app.get("/emails", async (req, res) => {
  try {
    const { limit = 50, offset = 0 } = req.query;
    const emails = await getAllEmails(parseInt(limit), parseInt(offset));
    const total = await getEmailCount();

    res.json({
      total,
      limit: parseInt(limit),
      offset: parseInt(offset),
      emails,
    });
  } catch (error) {
    console.error("Error getting emails:", error);
    res.status(500).json({ error: "Failed to get emails" });
  }
});

app.get("/emails/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const email = await getEmailById(id);

    if (!email) {
      return res.status(404).json({ error: `Email with id "${id}" not found` });
    }

    res.json(email);
  } catch (error) {
    console.error("Error getting email:", error);
    res.status(500).json({ error: "Failed to get email" });
  }
});

app.get("/emails/:id/html", async (req, res) => {
  try {
    const { id } = req.params;
    const email = await getEmailById(id);

    if (!email) {
      return res.status(404).send("Email not found");
    }

    res.setHeader("Content-Type", "text/html");
    res.send(email.html || email.text || "");
  } catch (error) {
    console.error("Error getting email HTML:", error);
    res.status(500).send("Failed to get email");
  }
});

// Delete email function
function deleteEmail(id) {
  return new Promise((resolve, reject) => {
    db.run(`DELETE FROM emails WHERE id = ?`, [id], function (err) {
      if (err) {
        reject(err);
      } else {
        resolve({ deleted: this.changes > 0 });
      }
    });
  });
}

// Delete email endpoint
app.delete("/emails/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await deleteEmail(id);

    if (!result.deleted) {
      return res.status(404).json({ error: `Email with id "${id}" not found` });
    }

    res.json({ success: true, message: "Email deleted successfully" });
  } catch (error) {
    console.error("Error deleting email:", error);
    res.status(500).json({ error: "Failed to delete email" });
  }
});

// Forward email via SMTP
app.post("/emails/:id/forward", async (req, res) => {
  try {
    const { id } = req.params;
    const { to, cc, bcc } = req.body;

    if (!to) {
      return res
        .status(400)
        .json({ error: "Recipient email (to) is required" });
    }

    if (!forwardTransporter) {
      return res.status(503).json({
        error: "Forward SMTP not configured",
        message:
          "Please configure FORWARD_SMTP_HOST, FORWARD_SMTP_USER, and FORWARD_SMTP_PASS",
      });
    }

    const email = await getEmailById(id);
    if (!email) {
      return res.status(404).json({ error: `Email with id "${id}" not found` });
    }

    // Prepare forward email
    const forwardSubject = `Fwd: ${email.subject || "No subject"}`;

    // Create forwarded message body for text version
    let forwardBody = `---------- Forwarded message ----------\n`;
    forwardBody += `From: ${email.from}\n`;
    forwardBody += `To: ${email.to}\n`;
    forwardBody += `Date: ${new Date(email.timestamp).toLocaleString()}\n`;
    forwardBody += `Subject: ${email.subject || "No subject"}\n\n`;

    // Add email content (convert HTML to text if needed)
    if (email.html) {
      // Strip HTML tags for plain text version
      const tmp = email.html.replace(/<[^>]*>/g, "");
      forwardBody += tmp.substring(0, 5000);
    } else if (email.text) {
      forwardBody += email.text.substring(0, 5000);
    }

    // Create HTML version - format forward header nicely
    let htmlContent = email.html || "";
    if (email.html) {
      const forwardHeader = `
        <div style="border-left: 3px solid #3498db; padding-left: 15px; margin-bottom: 20px; color: #7f8c8d; font-size: 12px;">
          <p style="margin: 0 0 5px 0;"><strong>---------- Forwarded message ----------</strong></p>
          <p style="margin: 2px 0;">From: ${email.from}</p>
          <p style="margin: 2px 0;">To: ${email.to}</p>
          <p style="margin: 2px 0;">Date: ${new Date(
            email.timestamp
          ).toLocaleString()}</p>
          <p style="margin: 2px 0;">Subject: ${
            email.subject || "No subject"
          }</p>
        </div>
      `;
      htmlContent = forwardHeader + email.html;
    }

    // Send email via SMTP
    const mailOptions = {
      from: FORWARD_SMTP_USER,
      to: to,
      cc: cc || undefined,
      bcc: bcc || undefined,
      subject: forwardSubject,
      text: forwardBody,
      html: htmlContent || undefined,
    };

    const info = await forwardTransporter.sendMail(mailOptions);

    res.json({
      success: true,
      message: "Email forwarded successfully",
      messageId: info.messageId,
      to: to,
      from: FORWARD_SMTP_USER,
    });
  } catch (error) {
    console.error("Error forwarding email:", error);
    res.status(500).json({
      error: "Failed to forward email",
      message: error.message,
    });
  }
});

// Serve static files from public directory
app.use(express.static(path.join(__dirname, "public")));

// Simple email viewer UI
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Health check
app.get("/health", async (req, res) => {
  try {
    const templates = getAvailableTemplates();
    const emailCount = await getEmailCount();
    res.json({
      status: "ok",
      service: "template-service",
      templates: templates.length,
      storedEmails: emailCount,
      smtp: {
        port: SMTP_PORT,
        host: "localhost",
      },
    });
  } catch (error) {
    console.error("Error in health check:", error);
    res.status(500).json({ status: "error", error: error.message });
  }
});

// Start HTTP server - listen on 0.0.0.0 to accept connections from outside container
app.listen(HTTP_PORT, "0.0.0.0", () => {
  const templates = getAvailableTemplates();
  console.log(`Template Service HTTP API running on port ${HTTP_PORT}`);
  console.log(
    `Templates loaded: ${templates.length} (${templates.join(", ")})`
  );
});

// Start SMTP server - listen on 0.0.0.0 to accept connections from outside container
smtpServer.listen(SMTP_PORT, "0.0.0.0", () => {
  console.log(`Template Service SMTP server running on port ${SMTP_PORT}`);
  if (SMTP_HOST) {
    console.log(`SMTP forwarding to: ${SMTP_HOST}:${SMTP_PORT_FORWARD}`);
  } else {
    console.log(`SMTP forwarding: DISABLED (emails will be logged only)`);
  }
});

// Handle errors
smtpServer.on("error", (err) => {
  console.error("SMTP Server error:", err);
});

// Graceful shutdown - close database connection
process.on("SIGINT", () => {
  console.log("\nShutting down...");
  db.close((err) => {
    if (err) {
      console.error("Error closing database:", err);
    } else {
      console.log("Database connection closed");
    }
    process.exit(0);
  });
});

process.on("SIGTERM", () => {
  console.log("\nShutting down...");
  db.close((err) => {
    if (err) {
      console.error("Error closing database:", err);
    } else {
      console.log("Database connection closed");
    }
    process.exit(0);
  });
});

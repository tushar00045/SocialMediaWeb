import { Client, Databases, ID } from "node-appwrite";
import { timingSafeEqual } from "node:crypto";

// Initialize Appwrite
const client = new Client()
  .setEndpoint(process.env.VITE_APP_APPWRITE_URL)
  .setProject(process.env.VITE_APPWRITE_PROJECT_ID)
  .setKey(process.env.VITE_APPWRITE_API_KEY);

const databases = new Databases(client);

// Verify n8n authentication
function isAuthorized(req) {
  const authHeader = req.headers.authorization || "";
  const secret = process.env.N8N_API_SECRET;

  if (!secret) return false;

  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(authHeader);

  return (
    actual.length === expected.length &&
    timingSafeEqual(actual, expected)
  );
}

// Generate slug from title
function generateSlug(title) {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 255);
}

export default async function handler(req, res) {
  // 1. Allow only POST requests
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  // 2. Verify API authentication
  if (!isAuthorized(req)) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized request"
    });
  }

  try {
    // 3. Get data from request
    const {
      title,
      content,
      featuredImage
    } = req.body || {};

    // 4. Validate title
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 255
    ) {
      return res.status(400).json({
        success: false,
        message: "Title is required (maximum 255 characters)"
      });
    }

    // 5. Validate content
    if (
      typeof content !== "string" ||
      !content.trim() ||
      content.length > 10000
    ) {
      return res.status(400).json({
        success: false,
        message: "Content is required (maximum 10000 characters)"
      });
    }

    // 6. Validate optional featured image
    if (featuredImage !== undefined &&featuredImage !== null &&
      (typeof featuredImage !== "string" ||featuredImage.length > 255)) {
      return res.status(400).json({
        success: false,
        message: "Invalid featured image URL"
      });
    }

    // 7. Generate slug
    const slug = generateSlug(title);

    if (!slug) {
      return res.status(400).json({
        success: false,
        message: "Unable to generate slug from title"
      });
    }

    // 8. Get automation owner details from environment
    const userid = process.env.AI_AGENT_USER_ID;
    const userName = process.env.AI_AGENT_USER_NAME;

    if (!userid || !userName) {
      return res.status(500).json({
        success: false,
        message: "AI agent owner configuration is missing"
      });
    }

    // 9. Prepare draft document
    const draftData = {
      title: title.trim(),
      slug,
      content: content.trim(),
      status: "PENDING_APPROVAL",
      userid,
      userName,
      createdAt: new Date().toISOString()
    };

    // Add featured image only when provided
    if (featuredImage?.trim()) {
      draftData.featuredImage = featuredImage.trim();
    }

    // 10. Save draft in Appwrite
    const draft = await databases.createDocument(
      process.env.VITE_APPWRITE_DATABASE_ID,
      process.env.VITE_APPWRITE_DRAFTS_COLLECTION_ID,
      ID.unique(),
      draftData
    );

    // 11. Return response
    return res.status(201).json({
      success: true,
      message: "Draft created successfully",
      draft: {
        id: draft.$id,
        title: draft.title,
        slug: draft.slug,
        content: draft.content,
        featuredImage: draft.featuredImage || null,
        status: draft.status,
        userid: draft.userid,
        userName: draft.userName,
        createdAt: draft.createdAt
      }
    });
  } catch (error) {
    console.error("APPWRITE ERROR:", {
      message: error.message,
      code: error.code,
      type: error.type,
      response: error.response
    });

    return res.status(500).json({
      success: false,
      message: "Failed to create draft",
      error: error.message,
      errorType: error.type,
      errorCode: error.code
    });
  }
}

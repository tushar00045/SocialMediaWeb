import { Client, Databases, ID ,Storage} from "node-appwrite";
import { timingSafeEqual } from "node:crypto";
import { InputFile } from "node-appwrite/file";
// Initialize Appwrite
const client = new Client()
  .setEndpoint(process.env.VITE_APP_APPWRITE_URL)
  .setProject(process.env.VITE_APPWRITE_PROJECT_ID)
  .setKey(process.env.VITE_APPWRITE_API_KEY);

const databases = new Databases(client);
const storage = new Storage(client);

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

async function uploadImageToAppwrite(imageUrl) {
  // Validate URL
  const url = new URL(imageUrl);

  if (url.protocol !== "https:") {
    throw new Error("Only HTTPS image URLs are allowed");
  }

  // Download image
  const response = await fetch(imageUrl);

  if (!response.ok) {
    throw new Error("Unable to download image");
  }

  // Validate image type
  const contentType = response.headers.get("content-type") || "";

  const extensions = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif"
  };

  const extension = extensions[contentType.split(";")[0].trim()];

  if (!extension) {
    throw new Error("Unsupported image format");
  }

  // Check image size (maximum 5 MB)
  const buffer = Buffer.from(await response.arrayBuffer());

  if (buffer.length > 5 * 1024 * 1024) {
    throw new Error("Image size exceeds 5 MB");
  }

  // Upload to Appwrite Storage
  const uploadedFile = await storage.createFile(
    process.env.VITE_APPWRITE_BUCKET_ID,
    ID.unique(),
    InputFile.fromBuffer(buffer, `ai-post.${extension}`)
  );

  return uploadedFile.$id;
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

    // 9. Upload featured image to Appwrite Storage
    let featuredImageId = null;

    if (featuredImage?.trim()) {
      featuredImageId = await uploadImageToAppwrite(
        featuredImage.trim()
      );
    }

    // 10. Prepare draft document
    const draftData = {
      title: title.trim(),
      slug,
      content: content.trim(),
      status: "PENDING_APPROVAL",
      userid,
      userName,
    };

    // Add featured image only when provided
    if (featuredImageId) {
      draftData.featuredImage = featuredImageId;
    }

    // 11. Save draft in Appwrite
    const draft = await databases.createDocument(
      process.env.VITE_APPWRITE_DATABASE_ID,
      process.env.VITE_APPWRITE_COLLECTION_ID10,
      ID.unique(),
      draftData
    );

    // 12. Return response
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

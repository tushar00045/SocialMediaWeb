
import { Client, Databases } from "node-appwrite";
import { timingSafeEqual } from "node:crypto";

function isAuthorized(req) {
  const secret = process.env.N8N_API_SECRET;
  if (!secret) return false;

  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(req.headers.authorization || "");

  return (
    expected.length === actual.length &&
    timingSafeEqual(expected, actual)
  );
}

function validDocumentId(id) {
  return (
    typeof id === "string" &&
    /^[a-zA-Z0-9._-]{1,36}$/.test(id)
  );
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  if (!isAuthorized(req)) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized request"
    });
  }

  const { draftId } = req.body || {};

  if (!validDocumentId(draftId)) {
    return res.status(400).json({
      success: false,
      message: "A valid draftId is required"
    });
  }

  try {
    const required = [
      "VITE_APP_APPWRITE_URL",
      "VITE_APPWRITE_PROJECT_ID",
      "VITE_APPWRITE_API_KEY",
      "VITE_APPWRITE_DATABASE_ID",
      "VITE_APPWRITE_COLLECTION_ID10",
      "VITE_APPWRITE_COLLECTION_ID"
    ];

    for (const name of required) {
      if (!process.env[name]) {
        throw new Error(`Missing server configuration: ${name}`);
      }
    }

    const client = new Client()
      .setEndpoint(process.env.VITE_APP_APPWRITE_URL)
      .setProject(process.env.VITE_APPWRITE_PROJECT_ID)
      .setKey(process.env.VITE_APPWRITE_API_KEY);

    const databases = new Databases(client);

    const databaseId = process.env.VITE_APPWRITE_DATABASE_ID;
    const draftsCollection =
      process.env.VITE_APPWRITE_COLLECTION_ID10;

    // 1. Find the draft.
    const draft = await databases.getDocument(
      databaseId,
      draftsCollection,
      draftId
    );

    // 2. Make repeated rejection requests safe.
    if (draft.status === "REJECTED") {
      return res.status(200).json({
        success: true,
        message: "This draft has already been rejected",
        draftId,
        status: "REJECTED"
      });
    }

    // 3. Only pending drafts can be rejected.
    if (draft.status !== "PENDING_APPROVAL") {
      return res.status(409).json({
        success: false,
        message: `Draft cannot be rejected from status: ${draft.status}`
      });
    }

    // 4. Update the draft. No post is created.
    const updatedDraft = await databases.updateDocument(
      databaseId,
      draftsCollection,
      draftId,
      {
        status: "REJECTED"
      }
    );

    return res.status(200).json({
      success: true,
      message: "Draft rejected successfully",
      draftId: updatedDraft.$id,
      status: updatedDraft.status
    });

  } catch (error) {
    console.error("Reject API error:", {
      message: error.message,
      code: error.code,
      type: error.type
    });

    return res.status(500).json({
      success: false,
      message: "Failed to reject the draft"
    });
  }
}

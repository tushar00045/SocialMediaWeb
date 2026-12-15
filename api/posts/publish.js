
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

function getDatabases() {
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

  return new Databases(client);
}

function validDocumentId(id) {
  return (
    typeof id === "string" &&
    /^[a-zA-Z0-9._-]{1,36}$/.test(id)
  );
}

function samePost(existing, expected) {
  return (
    existing.title === expected.title &&
    existing.content === expected.content &&
    existing.userid === expected.userid
  );
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed",
      receivedMethod: req.method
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
    const databases = getDatabases();

    const databaseId = process.env.VITE_APPWRITE_DATABASE_ID;
    const draftsCollection =
      process.env.VITE_APPWRITE_COLLECTION_ID10;
    const postsCollection =
      process.env.VITE_APPWRITE_COLLECTION_ID;

    // 1. Find the draft.
    const draft = await databases.getDocument(
      databaseId,
      draftsCollection,
      draftId
    );

    // 2. Make repeated approval requests safe.
    if (draft.status === "PUBLISHED") {
      return res.status(200).json({
        success: true,
        message: "This draft has already been published",
        postId: draft.publishedPostId || draftId
      });
    }

    // Allow PUBLISHING so a failed request can be retried.
    if (
      draft.status !== "PENDING_APPROVAL" &&
      draft.status !== "PUBLISHING"
    ) {
      return res.status(409).json({
        success: false,
        message: `Draft cannot be published from status: ${draft.status}`
      });
    }

    // 3. Mark the draft as being published.
    if (draft.status === "PENDING_APPROVAL") {
      await databases.updateDocument(
        databaseId,
        draftsCollection,
        draftId,
        { status: "PUBLISHING" }
      );
    }

    // 4. Prepare the post using your existing posts schema.
    const postData = {
      title: draft.title,
      content: draft.content,
      userid: draft.userid,
      userName: draft.userName,
      likes: 0,
      comments: 0,
      viewCount: 0,
      repostCount: 0,
      status:"active"
    };

    if (draft.featuredImage) {
      postData.featuredImage = draft.featuredImage;
    }

    // 5. Use the draft ID as the post ID.
    // This makes retries idempotent and prevents duplicate posts.
    let post;

    console.log("Content value:", draft.content);
    console.log("Content type:", typeof draft.content);

    try {
      post = await databases.createDocument(
        databaseId,
        postsCollection,
        draftId,
        postData
      );
    } catch (createError) {
      // A previous attempt may already have created this post.
      if (createError.code !== 409) {
        throw createError;
      }

      post = await databases.getDocument(
        databaseId,
        postsCollection,
        draftId
      );

      // Do not treat an unrelated document as this draft's post.
      if (!samePost(post, postData)) {
        throw new Error("Existing post does not match this draft");
      }
    }

    // 6. Mark the draft as published.
    await databases.updateDocument(
      databaseId,
      draftsCollection,
      draftId,
      {
        status: "PUBLISHED",
        approvedAt: new Date().toISOString(),
        publishedPostId: post.$id
      }
    );

    return res.status(200).json({
      success: true,
      message: "Post published successfully",
      postId: post.$id,
      draftId
    });

  } catch (error) {
    console.error("Publish API error:", {
      message: error.message,
      code: error.code,
      type: error.type
    });

    return res.status(500).json({
      success: false,
      message: "Failed to publish the draft. You can safely retry."
    });
  }
}

import DOMPurify from "dompurify";

function PostContent({ content, className = "" }) {
  const cleanContent = DOMPurify.sanitize(content || "", {
    USE_PROFILES: { html: true },
    SANITIZE_NAMED_PROPS: true
  });

  return (
    <div
      className={className}
      dangerouslySetInnerHTML={{
        __html: cleanContent
      }}
    />
  );
}

export default PostContent;

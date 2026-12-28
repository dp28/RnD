import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Do not fetch remote images or expose the diary URL to linked sites.
export default function DiaryStory({ text }: { text: string }) {
  return (
    <article className="story">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          img: ({ alt }) => <span>{alt || "[Image]"}</span>,
          a: ({ href, children }) =>
            href && /^(https?:\/\/|mailto:)/i.test(href) ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <>{children}</>
            ),
          table: ({ children }) => (
            <div className="table-scroll">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </article>
  );
}

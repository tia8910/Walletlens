import { Link, useParams } from 'react-router-dom'
import Logo from '../components/Logo'
import { AR_POSTS } from '../data/arabicBlog'
import { renderMarkdown, useBlogHead } from './Blog'

// The Arabic article at /ar/blog/:slug. This address used to load the English
// article once the app started, with the English page as its canonical, so a
// reader and a search engine both lost the Arabic one.
export default function BlogArabic() {
  const { slug } = useParams()
  const i = AR_POSTS.findIndex(p => p.slug === slug)
  const post = AR_POSTS[i]
  useBlogHead(post, '/ar/blog')

  return (
    <div className="doc-page" dir="rtl" lang="ar">
      <header className="doc-header"><Link to="/" className="doc-brand"><Logo size={26} /> WalletLens</Link></header>
      <article className="doc-article">
        {!post ? <h1>المقال غير موجود</h1> : (<>
          <p className="doc-meta">{post.date} · {post.readTime}</p>
          <h1>{post.title}</h1>
          <p className="blog-summary">{post.summary}</p>
          <hr className="blog-divider" />
          {renderMarkdown(post.content)}
          <hr className="blog-divider" />
          <div className="blog-cta-box">
            <strong>ابدأ متابعة محفظتك مجاناً</strong>
            <p>WalletLens مجاني بالكامل وبلا حساب، ومحفظتك محفوظة على جهازك.</p>
            <Link to="/dashboard/" className="blog-cta-btn">افتح WalletLens</Link>
          </div>
          <h2>مقالات أخرى</h2>
          <ul>
            {[1, 2, 3, 4].map(k => AR_POSTS[(i + k) % AR_POSTS.length]).map(p => (
              <li key={p.slug}><Link to={`/ar/blog/${p.slug}/`} style={{ color: 'var(--g-ink)' }}>{p.title}</Link></li>
            ))}
          </ul>
        </>)}
      </article>
      <footer className="doc-footer">
        {post && <Link to={`/blog/${slug}/`} lang="en">English</Link>}
        <Link to="/ar/free-net-worth-tracker/">متتبّع الثروة</Link>
        <Link to="/">WalletLens</Link>
      </footer>
    </div>
  )
}

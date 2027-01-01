// Every section of the theme but the header, for the other first-party themes too: they share these
// and add their own (P5.8.2).
import { type ProductGridComponent, ProductGrid } from './components/product-card.tsx';
import { announcementBar } from './sections/announcement-bar.tsx';
import { appBlockSection } from './sections/app-block.tsx';
import { blogPosts } from './sections/blog-posts.tsx';
import { collectionBanner } from './sections/collection-banner.tsx';
import { collectionGrid } from './sections/collection-grid.tsx';
import { collectionList } from './sections/collection-list.tsx';
import { collectionProductsWith } from './sections/collection-products.tsx';
import { comparison } from './sections/comparison.tsx';
import { contactForm } from './sections/contact-form.tsx';
import { countdown } from './sections/countdown.tsx';
import { customHtml } from './sections/custom-html.tsx';
import { faq } from './sections/faq.tsx';
import { featuredCollectionWith } from './sections/featured-collection.tsx';
import { featuredProduct } from './sections/featured-product.tsx';
import { footer } from './sections/footer.tsx';
import { gallery } from './sections/gallery.tsx';
import { hero } from './sections/hero.tsx';
import { imageWithText } from './sections/image-with-text.tsx';
import { logoList } from './sections/logo-list.tsx';
import { mainArticle } from './sections/main-article.tsx';
import { mainBlog } from './sections/main-blog.tsx';
import { mainCart } from './sections/main-cart.tsx';
import { mainPassword } from './sections/main-password.tsx';
import { mainPage } from './sections/main-page.tsx';
import { mainSearchWith } from './sections/main-search.tsx';
import { map } from './sections/map.tsx';
import { multiColumn } from './sections/multi-column.tsx';
import { newsletter } from './sections/newsletter.tsx';
import { notFound } from './sections/not-found.tsx';
import { productMain } from './sections/product-main.tsx';
import { productReviews } from './sections/product-reviews.tsx';
import { productPicksWith } from './sections/product-picks.tsx';
import { productRecommendationsWith } from './sections/product-recommendations.tsx';
import { richText } from './sections/rich-text.tsx';
import { stats } from './sections/stats.tsx';
import { testimonials } from './sections/testimonials.tsx';
import { video } from './sections/video.tsx';

/** In the order the editor offers them, with `Grid` wherever they list products. */
export const sharedSectionsWith = (Grid: ProductGridComponent) =>
  [
    announcementBar,
    footer,
    hero,
    featuredCollectionWith(Grid),
    collectionList,
    imageWithText,
    richText,
    multiColumn,
    blogPosts,
    featuredProduct,
    productPicksWith(Grid),
    testimonials,
    stats,
    comparison,
    logoList,
    faq,
    gallery,
    video,
    countdown,
    map,
    contactForm,
    newsletter,
    customHtml,
    appBlockSection,
    productMain,
    productReviews,
    productRecommendationsWith(Grid),
    collectionBanner,
    collectionProductsWith(Grid),
    collectionGrid,
    mainSearchWith(Grid),
    mainPage,
    mainBlog,
    mainArticle,
    mainCart,
    notFound,
    mainPassword,
  ] as const;

export const sharedSections = sharedSectionsWith(ProductGrid);

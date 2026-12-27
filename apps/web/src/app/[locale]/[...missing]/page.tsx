// Any other address: the site's own 404 page, in the language of the address.
import { notFound } from 'next/navigation';

export default function MissingPage(): never {
  notFound();
}

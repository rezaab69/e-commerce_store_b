// `@sb/theme-base/kit/client`: the browser's parts of a product page, for the client components of the
// other first-party themes (P5-WP10). Apart from the kit, whose sections run on the server alone.
export { ArrowIcon, CloseIcon } from './components/icons.tsx';
export {
  type ClientVariant,
  optionState,
  type PickerOption,
  ProductProvider,
  QuantityField,
  useProduct,
  variantFor,
  VariantPicker,
  VariantPrice,
} from './client/product-form.tsx';

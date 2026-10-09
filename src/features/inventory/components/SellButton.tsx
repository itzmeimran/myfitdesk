import { Button, type ButtonStyleProps } from "@/components/Button";
import { SaleIcon } from "@/core/ui/icons";
import type { ProductRow } from "../queries";

/**
 * "Sell" on a product. It opens the sale screen with this product already in
 * the cart rather than a one-product form, so the customer can add more
 * before paying and the whole thing becomes one invoice.
 */
export function SellButton({ product, variant = "secondary", size, fullWidth, className }: ButtonStyleProps & { product: ProductRow }) {
  const unavailable = product.status !== "active" || product.sellable_stock <= 0;
  return (
    <Button
      variant={variant}
      size={size}
      fullWidth={fullWidth}
      className={className}
      icon={SaleIcon}
      href={`/dashboard/inventory/new-sale?branch=${product.branch_id}&product=${product.id}`}
      disabled={unavailable}
    >
      Sell
    </Button>
  );
}

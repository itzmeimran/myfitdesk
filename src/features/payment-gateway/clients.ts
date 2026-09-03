import "server-only";
import { razorpayClient } from "@/features/payment-gateway/providers/razorpay";
import { phonepeClient } from "@/features/payment-gateway/providers/phonepe";
import type { PaymentGatewayClient } from "@/features/payment-gateway/provider";

export function getGatewayClient(provider: "razorpay" | "phonepe"): PaymentGatewayClient {
  return provider === "razorpay" ? razorpayClient : phonepeClient;
}

import type { Metadata } from "next";
import SellerChat from "@/components/SellerChat";
import { chatEnabled } from "@/lib/chat";
import { turnstileEnabled } from "@/lib/chat-guard";
import { config } from "@/lib/config";
import { uploadsEnabled } from "@/lib/r2";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Open your store in a chat — MyShop AI",
  description: "Tell the MyShop AI assistant what you sell. It opens your store and adds your products, and buyers anywhere pay you in naira.",
};

export default function ChatPage() {
  return (
    <main className="chat-page">
      <SellerChat
        full
        enabled={chatEnabled()}
        siteKey={turnstileEnabled() ? process.env.TURNSTILE_SITE_KEY : undefined}
        uploads={uploadsEnabled()}
        mcpUrl={`${config.publicUrl}/mcp`}
      />
    </main>
  );
}

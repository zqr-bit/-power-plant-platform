import type { Metadata } from "next";
import "./globals.css";
import "./polish.css";
import "./flow.css";
import "./station.css";

export const metadata: Metadata = {
  title: "金开新能毕节火电工程档案管理平台",
  description: "按阶段、岗位和审批流程管理工程建设档案",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}

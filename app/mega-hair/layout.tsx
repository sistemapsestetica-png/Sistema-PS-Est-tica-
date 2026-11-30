import type { Metadata } from "next";
import { Playfair_Display } from "next/font/google";

const serif = Playfair_Display({ subsets: ["latin"], weight: ["400", "500"], style: ["normal", "italic"], variable: "--mh-serif", display: "swap" });

const description = "Mega Hair na PS Estética, em São Bernardo do Campo: mais comprimento e volume com cor e textura combinadas ao seu fio. Faça o quiz de 1 minuto e agende sua avaliação.";

export const metadata: Metadata = {
  title: "Mega Hair em São Bernardo do Campo | PS Estética",
  description,
  alternates: { canonical: "https://quiz.psestetica.com.br/mega-hair" },
  openGraph: {
    title: "Mega Hair com acabamento natural | PS Estética",
    description,
    url: "https://quiz.psestetica.com.br/mega-hair",
    siteName: "PS Estética",
    locale: "pt_BR",
    type: "website",
    images: [{ url: "https://quiz.psestetica.com.br/mega-hair/depois-2.jpg" }],
  },
  twitter: { title: "Mega Hair com acabamento natural | PS Estética", description },
};

export default function MegaHairLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className={serif.variable}>{children}</div>;
}

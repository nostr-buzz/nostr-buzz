import { useSeoMeta } from "@unhead/react";
import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";

import { Bee3D } from "@/components/brand/Bee3D";
import { Button } from "@/components/ui/button";

import { t } from '@/lib/i18n';
const NotFound = () => {
  const location = useLocation();

  useSeoMeta({
    title: "404 · nostr.buzz",
    description: t('The page you are looking for could not be found. Return to your chats.'),
  });

  useEffect(() => {
    console.error(
      "404 Error: User attempted to access non-existent route:",
      location.pathname
    );
  }, [location.pathname]);

  return (
    <div className="chat-wallpaper flex min-h-dvh items-center justify-center p-6">
      <div className="text-center">
        <Bee3D interactive className="mx-auto size-56" />
        <h1 className="mt-2 font-display text-6xl font-extrabold tracking-tight">404</h1>
        <p className="mt-2 text-lg text-muted-foreground">{t('Page not found.')}</p>
        <Button asChild className="mt-6 rounded-full px-6">
          <Link to="/">{t('Back to chats')}</Link>
        </Button>
      </div>
    </div>
  );
};

export default NotFound;

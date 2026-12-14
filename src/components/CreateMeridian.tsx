"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useTransition, type ReactNode } from "react";
import { stageNewProject } from "@/lib/storage";
import { createProject, uid, type Project } from "@/lib/types";
import { useAuth } from "./AuthProvider";

export function CreateMeridian({
  children,
  className,
  template,
}: {
  children: ReactNode;
  className: string;
  template?: Project;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const [opening, startTransition] = useTransition();
  const target = useRef<string | null>(null);

  if (!user) {
    return <Link className={className} href="/login?next=/videos">{children}</Link>;
  }

  function prepare() {
    if (target.current) return;
    target.current = uid("vid");
    router.prefetch(`/studio/${target.current}`);
  }

  function open() {
    const now = Date.now();
    const project = template
      ? { ...structuredClone(template), id: uid("vid"), createdAt: now, updatedAt: now }
      : createProject();
    if (target.current) project.id = target.current;
    target.current = null;
    stageNewProject(project);
    startTransition(() => router.push(`/studio/${project.id}`));
  }

  return (
    <button
      type="button"
      className={className}
      onPointerEnter={prepare}
      onFocus={prepare}
      onClick={open}
      disabled={opening}
      aria-busy={opening}
    >
      {opening ? "Opening studio…" : children}
    </button>
  );
}

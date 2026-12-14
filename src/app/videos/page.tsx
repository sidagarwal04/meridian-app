"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "@/components/AuthProvider";
import { CreateMeridian } from "@/components/CreateMeridian";
import { PageShell } from "@/components/PageShell";
import { countDestinations, flagEmoji, formatRouteStatsSummary, haversineKm } from "@/lib/geo";
import {
  deleteProject,
  getCachedProjectsSync,
  preloadProjects,
  saveProject,
  subscribeProjects,
} from "@/lib/storage";
import { TEMPLATES } from "@/lib/templates";
import { THEMES, uid, type Project } from "@/lib/types";
import { useI18n } from "@/lib/i18n";

const GlobeThumbnail = dynamic(() => import("@/components/GlobeStage").then((mod) => mod.GlobeThumbnail), {
  ssr: false,
  loading: () => <div style={{ aspectRatio: "16 / 9" }} />,
});

const templates = TEMPLATES.map((tpl) => ({ ...tpl, ...countDestinations(tpl.project.stops) }));
const emptySnapshot = () => null;

export default function Page() {
  const { ready, user } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const projects = useSyncExternalStore(subscribeProjects, user ? getCachedProjectsSync : emptySnapshot, emptySnapshot);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      router.replace("/login?next=/videos");
      return;
    }
    void preloadProjects();
  }, [ready, user, router]);

  const distanceOf = (project: Project) => {
    let km = 0;
    for (let i = 1; i < project.stops.length; i++) {
      km += haversineKm(project.stops[i - 1], project.stops[i]);
    }
    return Math.round(km);
  };

  return (
    <PageShell>
      <div className="page">
        <div className="library-header">
          <div>
            <span className="hero-badge">
              <span className="badge-dot" /> Route Studio Library
            </span>
            <h1 style={{ textAlign: "left", margin: "10px 0 6px" }}>{t("myVideos")}</h1>
            <p className="library-sub">
              {user
                ? `Signed in as ${user.email} · Routes & settings sync across your devices. Personal stop photos stay local to the device where they were added.`
                : ""}
            </p>
          </div>
          <CreateMeridian className="btn primary lg">
            ✦ + {t("createVideo")}
          </CreateMeridian>
        </div>

        {projects?.length ? (
          <div className="video-grid">
            {projects.map((project) => (
              <article key={project.id} className="video-card">
                <Link href={`/studio/${project.id}`} className="card-globe-preview" aria-label={`Edit ${project.title}`}>
                  <GlobeThumbnail project={project} />
                  <span className="card-theme-badge">{THEMES[project.style.theme]?.label ?? "Earth"}</span>
                </Link>
                <div className="video-copy">
                  <div className="card-meta-row">
                    <span>
                      {formatRouteStatsSummary(project.stops, distanceOf(project), project.style.units)}
                    </span>
                    <span>·</span>
                    <span>{project.style.aspect}</span>
                  </div>
                  <h2>{project.title}</h2>
                  <p className="route-stops-preview">
                    {project.stops
                      .map((stop) => `${stop.code ? `${flagEmoji(stop.code)} ` : ""}${stop.name}`)
                      .join(" → ")}
                  </p>
                  <p className="meta">Updated {new Date(project.updatedAt).toLocaleString()}</p>
                </div>
                <div className="video-actions">
                  <Link className="btn primary sm" href={`/studio/${project.id}`}>
                    ✎ Edit in Studio
                  </Link>
                  <Link className="btn ghost sm" href={`/watch/${project.id}`}>
                    ▶ Watch
                  </Link>
                  <button
                    className="btn ghost sm"
                    onClick={async () => {
                      const copy: Project = {
                        ...structuredClone(project),
                        id: uid("vid"),
                        title: `${project.title} copy`,
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                      };
                      await saveProject(copy);
                    }}
                  >
                    Duplicate
                  </button>
                  <button
                    className="btn ghost sm danger-hover"
                    onClick={async () => {
                      await deleteProject(project.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : projects === null ? (
          <p className="library-sub" role="status">Syncing saved Meridians…</p>
        ) : (
          <div className="empty-library-card">
            <span className="feature-icon" style={{ margin: "0 auto" }}>🌍</span>
            <h2>No Meridians yet</h2>
            <p>Edit the starter route or pick a curated template below to launch the Studio.</p>
            <CreateMeridian className="btn primary lg">
              ✦ Create your first Meridian
            </CreateMeridian>
          </div>
        )}

        {/* Quick-Start From Template Strip */}
        <div className="template-quickstart-section">
          <div className="section-heading-row">
            <div>
              <span className="section-kicker">Quick Start</span>
              <h3>Start from a curated itinerary</h3>
            </div>
          </div>
          <div className="template-pill-grid">
            {templates.map((tpl) => (
              <CreateMeridian
                key={tpl.id}
                className="template-quick-card"
                template={tpl.project}
              >
                <div>
                  <strong>{tpl.title}</strong>
                  <span>
                    {tpl.countries} {tpl.countries === 1 ? "Country" : "Countries"} ·{" "}
                    {tpl.cities} {tpl.cities === 1 ? "City" : "Cities"} ·{" "}
                    {tpl.project.stops
                      .slice(0, 3)
                      .map((s) => s.name)
                      .join(" → ")}
                  </span>
                </div>
                <span className="hit-add-pill">Use →</span>
              </CreateMeridian>
            ))}
          </div>
        </div>
      </div>
    </PageShell>
  );
}

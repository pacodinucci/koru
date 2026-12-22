"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import {
  ChevronDown,
  ChevronUp,
  LayoutDashboard,
  Home,
  FileText,
  FolderOpen,
  NotebookPen,
  CalendarDays,
  Mail,
  MountainSnow,
  Users,
  HandCoins,
  PackageSearch,
  ShieldCheck,
  User2,
  SlidersHorizontal,
} from "lucide-react";

import { getCmsContentNavigation } from "@/modules/cms/content-page-config";
import { DevelopmentViewSwitcher } from "@/modules/auth/components/development-view-switcher";
import { CmsLandingEditor } from "@/modules/dashboard/components/cms-landing-editor";
import {
  DashboardEditorPanelLayout,
  DashboardEditorPanelProvider,
  useDashboardEditorPanel,
} from "@/modules/dashboard/components/dashboard-editor-panel";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { CurrentUserAvatarImage } from "@/components/current-user-avatar";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import type { LandingTextMap } from "@/modules/landing/types/landing-text";
import {
  isAdminRole,
  isSuperAdminRole,
  type AppUserRole,
} from "@/modules/auth/roles";
import type { PermissionKey } from "@/modules/auth/permissions/permission-catalog";
import { authorizeContacts } from "@/modules/contacts/contacts.domain";

const contentNavigationItems = [
  { key: "navbar", label: "Navbar", parent: undefined },
  { key: "footer", label: "Footer", parent: undefined },
  { key: "landing", label: "Landing", parent: undefined },
  { key: "quienes-somos", label: "Quienes Somos", parent: undefined },
  { key: "como-acompanamos", label: "Cómo acompañamos", parent: undefined },
  ...getCmsContentNavigation().map(({ key, label, parent }) => ({
    key,
    label,
    parent,
  })),
].sort((left, right) => {
  const leftGroup = left.parent?.split(" · ")[0] ?? left.label;
  const rightGroup = right.parent?.split(" · ")[0] ?? right.label;
  const groupOrder = leftGroup.localeCompare(rightGroup, "es");
  if (groupOrder !== 0) return groupOrder;
  if (!left.parent) return -1;
  if (!right.parent) return 1;
  return left.label.localeCompare(right.label, "es");
});

type DashboardShellProps = {
  userEmail: string;
  userRole?: AppUserRole;
  userPermissions?: readonly PermissionKey[];
  cmsPages?: Array<{
    slug: string;
    isDynamic?: boolean;
  }>;
  initialTextMap?: LandingTextMap;
  cmsPageSlug?: string;
  cmsPreviewUrl?: string;
  editorMode?: "layout" | "page";
  breadcrumbPage?: string;
  children?: ReactNode;
  contentHeader?: ReactNode;
  sidePanelContent?: ReactNode;
  contentNoPadding?: boolean;
  showPanelToggle?: boolean;
  panelDefaultOpen?: boolean;
};

export function DashboardShell({
  userEmail,
  userRole = "ADMIN",
  userPermissions,
  cmsPages = [],
  initialTextMap,
  cmsPageSlug = "/",
  cmsPreviewUrl,
  editorMode = "page",
  breadcrumbPage = "CMS",
  children,
  contentHeader,
  sidePanelContent,
  contentNoPadding = false,
  showPanelToggle = false,
  panelDefaultOpen = false,
}: DashboardShellProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentEditorSlug = searchParams.get("slug") ?? "/";
  const isHomeActive = pathname === "/dashboard";
  const isKanbanActive = pathname.startsWith("/dashboard/kanban");
  const isBlogActive = pathname.startsWith("/dashboard/blog");
  const isCalendarActive = pathname === "/dashboard/calendar" || pathname.startsWith("/dashboard/calendar/");
  const isCalendarPermissionsActive = pathname.startsWith("/dashboard/calendar-permissions");
  const isBasecampActive = pathname.startsWith("/dashboard/basecamp");
  const isUsersActive = pathname.startsWith("/dashboard/users");
  const isRolesActive = pathname.startsWith("/dashboard/roles");
  const isMailingActive = pathname.startsWith("/dashboard/mailing");
  const isStudentsActive = pathname.startsWith("/dashboard/students");
  const isFamiliesActive = pathname.startsWith("/dashboard/families");
  const isTeachersActive = pathname.startsWith("/dashboard/teachers");
  const isReportsActive = pathname.startsWith("/dashboard/reportes");
  const isPsychopedagogyActive = pathname.startsWith(
    "/dashboard/psicopedagogia",
  );
  const isAgreementsActive = pathname.startsWith(
    "/dashboard/acuerdos-seguimiento",
  );
  const isOwnAgreementsActive = pathname.startsWith(
    "/dashboard/mis-acuerdos-seguimiento",
  );
  const isLayoutActive = pathname.startsWith("/dashboard/diseno");
  const isContentActive = pathname.startsWith("/dashboard/content");
  const isDocumentsActive = pathname.startsWith("/dashboard/documentos");
  const isCashFundActive = pathname.startsWith("/dashboard/caja-chica");
  const isInventoryActive = pathname.startsWith("/dashboard/inventario");
  const isAdministrationActive = pathname.startsWith(
    "/dashboard/administracion",
  );
  const isPageEditorActive =
    pathname.startsWith("/dashboard/pages/edit") ||
    /^\/dashboard\/pages\/[^/]+$/.test(pathname);
  const pathnamePageSegment = pathname.startsWith("/dashboard/pages/")
    ? pathname.replace("/dashboard/pages/", "")
    : "";
  const currentPathSlug =
    pathnamePageSegment && pathnamePageSegment !== "landing"
      ? `/${decodeURIComponent(pathnamePageSegment)}`
      : null;
  const isLandingActive = pathname.startsWith("/dashboard/pages/landing");
  const isCmsActive = isLayoutActive || isLandingActive || isPageEditorActive;
  const [cmsOpen, setCmsOpen] = useState(isCmsActive);
  const [pagesOpen, setPagesOpen] = useState(isLandingActive);
  const [contentOpen, setContentOpen] = useState(isContentActive);
  const isAdmin = isAdminRole(userRole);
  const isSuperAdmin = isSuperAdminRole(userRole);
  const canViewBasecamp =
    userRole === "ADMIN" ||
    userRole === "SUPERADMIN" ||
    userRole === "TEACHER" ||
    userRole === "ADMIN_TEACHER";
  const permissionSet = new Set(userPermissions);
  const canViewContacts = authorizeContacts(userRole, userPermissions);
  const can = (permission: PermissionKey) =>
    isSuperAdmin || (userPermissions ? permissionSet.has(permission) : isAdmin);
  const showCmsNavigation = false;
  const sidebarMenuButtonClass =
    "h-10 rounded-xl px-3 text-slate-600 hover:bg-[color-mix(in_srgb,var(--brand-600)_14%,white)] hover:text-[var(--brand-700)] data-active:bg-[color-mix(in_srgb,var(--brand-600)_14%,white)] data-active:text-[var(--brand-700)]";

  return (
    <SidebarProvider>
      <Sidebar
        variant="inset"
        collapsible="icon"
        className="[font-family:var(--font-montserrat)]"
      >
        <SidebarHeader>
          <div className="flex items-center justify-center px-3 py-3 group-data-[collapsible=icon]:px-1 group-data-[collapsible=icon]:py-2">
            <Link href="/" aria-label="Volver al inicio">
              <Image
                src="/branding/koru-logo.png"
                alt="Koru"
                width={120}
                height={34}
                className="h-10 w-auto object-contain group-data-[collapsible=icon]:h-8 group-data-[collapsible=icon]:w-8"
                priority
              />
            </Link>
          </div>
        </SidebarHeader>

        <SidebarContent>
          {can("dashboard.access") ? (
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1">
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      tooltip="Inicio"
                      aria-label="Inicio"
                      hidden={!can("dashboard.access")}
                      isActive={isHomeActive}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard" />}
                    >
                      <Home />
                      <span>Inicio</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {userRole !== "PSYCHOPEDAGOGY_TEACHER" ? <SidebarMenuItem>
                    <SidebarMenuButton
                      tooltip="Kanban"
                      aria-label="Kanban"
                      isActive={isKanbanActive}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard/kanban" />}
                    >
                      <LayoutDashboard />
                      <span>Kanban</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem> : null}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
          {isAdmin ? (
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      tooltip="Agente"
                      aria-label="Agente"
                      isActive={pathname.startsWith("/dashboard/agent")}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard/agent" />}
                    >
                      <SlidersHorizontal />
                      <span>Agente</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
          {can("students.view") ||
          can("families.view") ||
          isSuperAdmin ||
          can("psychopedagogy.view") ||
          canViewBasecamp ||
          can("calendar.view") ? (
            <SidebarGroup>
              <SidebarGroupLabel className="text-slate-500">
                Gestión escolar
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1">
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      tooltip="Alumnos"
                      aria-label="Alumnos"
                      hidden={!can("students.view")}
                      isActive={isStudentsActive}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard/students" />}
                    >
                      <Users />
                      <span>Alumnos</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {can("families.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Familias"
                        aria-label="Familias"
                        isActive={isFamiliesActive && !pathname.startsWith("/dashboard/families/rubrics")}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/families" />}
                      >
                        <Users />
                        <span>Familias</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  {can("families.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Rubros"
                        aria-label="Rubros"
                        isActive={pathname.startsWith("/dashboard/families/rubrics")}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/families/rubrics" />}
                      >
                        <HandCoins />
                        <span>Rubros</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  {isSuperAdmin ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Docentes"
                        aria-label="Docentes"
                        isActive={isTeachersActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/teachers" />}
                      >
                        <User2 />
                        <span>Docentes</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  {canViewBasecamp ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Basecamp"
                        aria-label="Basecamp"
                        isActive={isBasecampActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/basecamp" />}
                      >
                        <MountainSnow />
                        <span>Basecamp</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      tooltip="Calendario"
                      aria-label="Calendario"
                      hidden={!can("calendar.view")}
                      isActive={isCalendarActive}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard/calendar" />}
                    >
                      <CalendarDays />
                      <span>Calendario</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {userRole === "TEACHER" || userRole === "ADMIN_TEACHER" ? (
                    <>
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          tooltip="Acuerdos de Seguimiento"
                          aria-label="Acuerdos de Seguimiento"
                          isActive={isAgreementsActive}
                          className={sidebarMenuButtonClass}
                          render={
                            <Link href="/dashboard/acuerdos-seguimiento" />
                          }
                        >
                          <NotebookPen />
                          <span>Acuerdos de Seguimiento</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          tooltip="Mis acuerdos de seguimiento"
                          aria-label="Mis acuerdos de seguimiento"
                          isActive={isOwnAgreementsActive}
                          className={sidebarMenuButtonClass}
                          render={<Link href="/dashboard/mis-acuerdos-seguimiento" />}
                        >
                          <NotebookPen />
                          <span>Mis acuerdos de seguimiento</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          tooltip="Reportes"
                          aria-label="Reportes"
                          isActive={isReportsActive}
                          className={sidebarMenuButtonClass}
                          render={<Link href="/dashboard/reportes" />}
                        >
                          <FileText />
                          <span>Reportes</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    </>
                  ) : null}
                  {can("psychopedagogy.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Psicopedagogía"
                        aria-label="Psicopedagogía"
                        isActive={isPsychopedagogyActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/psicopedagogia" />}
                      >
                        <NotebookPen />
                        <span>Psicopedagogía</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
          {isSuperAdmin ||
          can("cash-fund.view") ||
          can("inventory.view") ||
          can("documents.view") ? (
            <SidebarGroup>
              <SidebarGroupLabel className="text-slate-500">
                Operaciones
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1">
                  {isSuperAdmin ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Administración"
                        aria-label="Administración"
                        isActive={isAdministrationActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/administracion" />}
                      >
                        <SlidersHorizontal />
                        <span>Administración</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      tooltip="Caja chica"
                      aria-label="Caja chica"
                      hidden={!can("cash-fund.view")}
                      isActive={isCashFundActive}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard/caja-chica" />}
                    >
                      <HandCoins />
                      <span>Caja chica</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      tooltip="Inventario"
                      aria-label="Inventario"
                      hidden={!can("inventory.view")}
                      isActive={isInventoryActive}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard/inventario" />}
                    >
                      <PackageSearch />
                      <span>Inventario</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {can("documents.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Documentos"
                        aria-label="Documentos"
                        isActive={isDocumentsActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/documentos" />}
                      >
                        <FolderOpen />
                        <span>Documentos</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
          {canViewContacts || can("mailing.view") || can("blog.view") || can("content.view") ? (
            <SidebarGroup>
              <SidebarGroupLabel className="text-slate-500">
                Comunicación y web
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1">
                  {canViewContacts ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Contactos"
                        aria-label="Contactos"
                        isActive={pathname.startsWith("/dashboard/contactos")}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/contactos" />}
                      >
                        <Mail />
                        <span>Contactos</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  {can("mailing.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Mailing"
                        aria-label="Mailing"
                        isActive={isMailingActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/mailing" />}
                      >
                        <Mail />
                        <span>Mailing</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  <SidebarMenuItem className="hidden md:block">
                    <SidebarMenuButton
                      tooltip="Blog"
                      aria-label="Blog"
                      hidden={!can("blog.view")}
                      isActive={isBlogActive}
                      className={sidebarMenuButtonClass}
                      render={<Link href="/dashboard/blog" />}
                    >
                      <NotebookPen />
                      <span>Blog</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {showCmsNavigation && can("content.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="CMS"
                        aria-label="CMS"
                        isActive={isCmsActive}
                        className={sidebarMenuButtonClass}
                        onClick={() => setCmsOpen((previous) => !previous)}
                      >
                        <LayoutDashboard />
                        <span>CMS</span>
                        <ChevronDown
                          className={`ml-auto transition-transform ${cmsOpen ? "rotate-180" : ""}`}
                        />
                      </SidebarMenuButton>

                      {cmsOpen ? (
                        <SidebarMenuSub>
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton
                              isActive={isLayoutActive}
                              render={<Link href="/dashboard/diseno" />}
                            >
                              <LayoutDashboard />
                              <span>Layout</span>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton
                              isActive={isLandingActive || isPageEditorActive}
                              onClick={() =>
                                setPagesOpen((previous) => !previous)
                              }
                            >
                              <FileText />
                              <span>Pages</span>
                              <ChevronDown
                                className={`ml-auto transition-transform ${pagesOpen ? "rotate-180" : ""}`}
                              />
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                          {pagesOpen ? (
                            <SidebarMenuSub className="mx-6">
                              {cmsPages.map((page) => {
                                const href =
                                  page.slug === "/"
                                    ? "/dashboard/pages/landing"
                                    : `/dashboard/pages/${encodeURIComponent(page.slug.slice(1))}`;
                                const isCurrent =
                                  (pathname === "/dashboard/pages/edit" &&
                                    decodeURIComponent(currentEditorSlug) ===
                                      page.slug) ||
                                  currentPathSlug === page.slug;

                                return (
                                  <SidebarMenuSubItem key={page.slug}>
                                    <SidebarMenuSubButton
                                      isActive={isCurrent}
                                      render={<Link href={href} />}
                                    >
                                      <FileText />
                                      <span>
                                        {page.slug === "/"
                                          ? "Landing"
                                          : page.slug}
                                      </span>
                                    </SidebarMenuSubButton>
                                  </SidebarMenuSubItem>
                                );
                              })}
                            </SidebarMenuSub>
                          ) : null}
                        </SidebarMenuSub>
                      ) : null}
                    </SidebarMenuItem>
                  ) : null}
                  {can("content.view") ? (
                    <SidebarMenuItem className="hidden md:block">
                      <SidebarMenuButton
                        tooltip="Contenido"
                        aria-label="Contenido"
                        isActive={isContentActive}
                        className={sidebarMenuButtonClass}
                        aria-expanded={contentOpen}
                        aria-controls={
                          contentOpen
                            ? "dashboard-content-navigation"
                            : undefined
                        }
                        onClick={() => setContentOpen((previous) => !previous)}
                      >
                        <FileText />
                        <span>Contenido</span>
                        <ChevronDown
                          className={`ml-auto transition-transform ${contentOpen ? "rotate-180" : ""}`}
                        />
                      </SidebarMenuButton>

                      {contentOpen ? (
                        <SidebarMenuSub
                          id="dashboard-content-navigation"
                          className="koru-scrollbar-minimal max-h-[55dvh] overflow-y-auto pr-1"
                        >
                          {contentNavigationItems.map(
                            ({ key, label, parent }) => (
                              <SidebarMenuSubItem key={key}>
                                <SidebarMenuSubButton
                                  isActive={
                                    pathname === `/dashboard/content/${key}`
                                  }
                                  className={parent ? "pl-6" : undefined}
                                  render={
                                    <Link href={`/dashboard/content/${key}`} />
                                  }
                                >
                                  <FileText />
                                  <span className="truncate">
                                    {parent ? `↳ ${label}` : label}
                                  </span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            ),
                          )}
                        </SidebarMenuSub>
                      ) : null}
                    </SidebarMenuItem>
                  ) : null}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
          {can("users.view") || can("roles.view") || can("calendar.permissions.manage") ? (
            <SidebarGroup>
              <SidebarGroupLabel className="text-slate-500">
                Sistema
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1">
                  {can("users.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Usuarios"
                        aria-label="Usuarios"
                        isActive={isUsersActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/users" />}
                      >
                        <Users />
                        <span>Usuarios</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  {can("calendar.permissions.manage") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Permisos del calendario"
                        aria-label="Permisos del calendario"
                        isActive={isCalendarPermissionsActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/calendar-permissions" />}
                      >
                        <CalendarDays />
                        <span>Permisos del calendario</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  {can("roles.view") ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        tooltip="Roles"
                        aria-label="Roles"
                        isActive={isRolesActive}
                        className={sidebarMenuButtonClass}
                        render={<Link href="/dashboard/roles" />}
                      >
                        <ShieldCheck />
                        <span>Roles</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
        </SidebarContent>

        <SidebarFooter>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  className="h-10 w-full justify-start rounded-xl border border-slate-200 bg-white px-2"
                />
              }
            >
              <Avatar className="size-6">
                <CurrentUserAvatarImage alt={userEmail} />
                <AvatarFallback>
                  {userEmail.slice(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <span className="truncate text-sm">{userEmail}</span>
              <ChevronUp className="ml-auto h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="start"
              className="w-56 [font-family:var(--font-montserrat)]"
            >
              <DropdownMenuItem>
                <User2 className="h-4 w-4" />
                Mi cuenta
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem>Cerrar sesión</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="h-svh min-w-0 max-w-full overflow-hidden bg-slate-50 md:h-[calc(100svh-1rem)]">
        <DashboardEditorPanelProvider
          defaultOpen={panelDefaultOpen || editorMode === "layout"}
        >
          <DashboardCanvas
            initialTextMap={initialTextMap}
            cmsPageSlug={cmsPageSlug}
            cmsPreviewUrl={cmsPreviewUrl}
            editorMode={editorMode}
            breadcrumbPage={breadcrumbPage}
            contentHeader={contentHeader}
            sidePanelContent={sidePanelContent}
            contentNoPadding={contentNoPadding}
            showPanelToggle={showPanelToggle}
          >
            {children}
          </DashboardCanvas>
        </DashboardEditorPanelProvider>
      </SidebarInset>
    </SidebarProvider>
  );
}

function DashboardCanvas({
  initialTextMap,
  cmsPageSlug,
  cmsPreviewUrl,
  editorMode,
  breadcrumbPage,
  children,
  contentHeader,
  sidePanelContent,
  contentNoPadding,
  showPanelToggle,
}: {
  initialTextMap?: LandingTextMap;
  cmsPageSlug: string;
  cmsPreviewUrl?: string;
  editorMode: "layout" | "page";
  breadcrumbPage: string;
  children?: ReactNode;
  contentHeader?: ReactNode;
  sidePanelContent?: ReactNode;
  contentNoPadding: boolean;
  showPanelToggle: boolean;
}) {
  const { open, setOpen } = useDashboardEditorPanel();
  const isCmsEditor = !children;
  const canUsePanel = isCmsEditor || showPanelToggle;

  return (
    <div className="flex h-full min-h-0 min-w-0 max-w-full flex-1 flex-col overflow-hidden">
      <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-md">
        <SidebarTrigger />
        <SidebarSeparator orientation="vertical" className="h-5" />

        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>Dashboard</BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{breadcrumbPage}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <div className="ml-auto">
          <DevelopmentViewSwitcher />
        </div>

        {canUsePanel ? (
          <Button
            type="button"
            variant={open ? "secondary" : "ghost"}
            size="icon-sm"
            className=""
            onClick={() => setOpen(!open)}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span className="sr-only">Toggle right sidebar</span>
          </Button>
        ) : null}
      </header>

      {isCmsEditor ? (
        <DashboardEditorPanelLayout
          className="min-h-0 h-full flex-1"
          variant="flush"
        >
          <main className="h-full min-h-0 min-w-0 overflow-hidden p-0">
            <CmsLandingEditor
              initialTextMap={initialTextMap ?? {}}
              pageSlug={cmsPageSlug}
              previewUrl={cmsPreviewUrl}
              frameVariant="flush"
              editorMode={editorMode}
            />
          </main>
        </DashboardEditorPanelLayout>
      ) : canUsePanel ? (
        <div className="flex h-full min-h-0 min-w-0 max-w-full flex-1 flex-col overflow-hidden">
          {contentHeader ? (
            <div className="border-b border-slate-200 bg-white px-2 py-2 md:px-3 lg:px-4">
              {contentHeader}
            </div>
          ) : null}
          <DashboardEditorPanelLayout
            className="min-h-0 flex-1"
            variant="flush"
            panelContent={sidePanelContent}
          >
            <main
              className={`h-full min-h-0 min-w-0 max-w-full overflow-x-clip overflow-y-auto ${contentNoPadding ? "p-0" : "p-2 md:p-3 lg:p-4"}`}
            >
              {children}
            </main>
          </DashboardEditorPanelLayout>
        </div>
      ) : (
        <main className="h-full min-h-0 min-w-0 max-w-full overflow-x-clip overflow-y-auto p-2 md:p-3 lg:p-4">
          {children}
        </main>
      )}
    </div>
  );
}

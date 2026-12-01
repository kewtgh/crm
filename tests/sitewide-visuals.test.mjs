import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {navigationDestinations} from '../lib/navigation-destinations.ts';
import {destinationIconNames,destinationIcon,workspaceLinkIcon} from '../lib/workspace-visuals.ts';
import {uiIcons} from '../components/ui-icon.tsx';
import {PageHeader,WorkspaceIconContext} from '../components/workspace-heading.tsx';
test('every canonical navigation destination has an intentional semantic icon',()=>{
 assert.deepEqual(Object.keys(destinationIconNames).sort(),navigationDestinations.map(d=>d.id).sort());
 for(const d of navigationDestinations){assert.ok(uiIcons[destinationIcon(d.id)]);assert.equal(workspaceLinkIcon(d.href),destinationIcon(d.id));}
});
test('each navigation destination renders one module h1, its decorative icon and the supplied action',()=>{
 for(const d of navigationDestinations){
  const html=renderToStaticMarkup(React.createElement(WorkspaceIconContext.Provider,{value:destinationIcon(d.id)},
   React.createElement(PageHeader,{title:'Fictional workspace',description:'Workspace details',actions:React.createElement('button',null,'View history')})));
  assert.equal((html.match(/<h1\b/g)??[]).length,1);
  assert.match(html,/<h1>Fictional workspace<\/h1>/);
  assert.match(html,/page-header-description[^>]*>Workspace details/);
  assert.match(html,/<button>View history<\/button>/);
  assert.ok(html.includes('data-icon="'+destinationIcon(d.id)+'"'));
  assert.match(html,/aria-hidden="true"/);
 }
});
test('all operational component h1 headings use the shared heading or existing record avatar',()=>{
 const exceptions=new Set(['workspace-heading.tsx','record-header.tsx','auth-form.tsx','device-verification-form.tsx','first-login-security.tsx','password-reset-forms.tsx','public-portal-page.tsx','data-state.tsx']);
 for(const file of readdirSync('components').filter(f=>f.endsWith('.tsx')&&!exceptions.has(f)))assert.doesNotMatch(readFileSync('components/'+file,'utf8'),/<h1[ >]/,file);
 for(const file of readdirSync('components').filter(f=>f.endsWith('.tsx')&&f!=='workspace-heading.tsx'))assert.doesNotMatch(readFileSync('components/'+file,'utf8'),/className="[^"\n]*\bpage-heading-row\b/,file);
 const css=readFileSync('app/workspace-theme.css','utf8');for(const space of ['relationships','students','commercial','management','governance','admin','account'])assert.ok(css.includes('data-workspace-space='+space));
 assert.doesNotMatch(css,/\.status-badge|\.danger-button|(?:^|[;{])content:/);
});

test('communication subroutes use the same icon as their workspace heading',()=>{
 for(const href of ['/messages','/messages?tab=bulk','/messages?tab=templates','/messages?tab=portal'])assert.equal(workspaceLinkIcon(href),destinationIcon('messages'));
 assert.match(readFileSync('components/revenue-workspace.tsx','utf8'),/<PageHeader\b/);
 assert.doesNotMatch(readFileSync('components/revenue-workspace.tsx','utf8'),/<PageHeader[^>]*title=\{<UiIcon/);
});

test('student and organization directories use module headings while entity views retain identity headers',()=>{
 const students=readFileSync('components/v200-workspaces.tsx','utf8');
 assert.match(students,/<PageHeader title=\{t\("ux\.nav\.students"\)\}/);
 assert.match(students,/<RecordHeader nameZh=\{detail\.nameZh\} nameEn=\{detail\.nameEn\} avatar=\{<GraduationCap/);
 assert.doesNotMatch(readFileSync('components/module-page.tsx','utf8'),/RecordHeader/);
 for(const file of ['contact-workspace.tsx','customer-360-page.tsx'])assert.match(readFileSync('components/'+file,'utf8'),/<RecordHeader nameZh=\{data\.nameZh\} nameEn=\{data\.nameEn\} avatar=/);
});

test('website brand copy and active sharing assets use ewaya while internal identifiers remain compatible',()=>{
 for(const file of readdirSync('lib/i18n/locales').filter(f=>f.endsWith('.ts')))assert.doesNotMatch(readFileSync('lib/i18n/locales/'+file,'utf8'),/Lumina/);
 for(const file of ['app/layout.tsx','app/global-error.tsx','app/portal/invite/[token]/page.tsx','lib/auth/totp.ts','app/api/settings/mfa/route.ts','infrastructure/email-delivery-worker/src/templates.js'])assert.doesNotMatch(readFileSync(file,'utf8'),/Lumina/);
 assert.match(readFileSync('app/layout.tsx','utf8'),/\/brand\/ewaya-social\.png/);
 assert.match(readFileSync('components/i18n-provider.tsx','utf8'),/lumina-locale/);
 assert.match(readFileSync('lib/trusted-devices.ts','utf8'),/crm_trusted_device/);
});

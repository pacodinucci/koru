import test from 'node:test';
import assert from 'node:assert/strict';
import { createActualAgentIdentity } from '../src/modules/agent/identity.ts';

test('read permissions and family context come only from verified actual identity',async()=>{
  let permissions=['students.view'];
  let roleActive=true;
  const actual=createActualAgentIdentity(async()=>({id:'actual',permissionKeys:permissions,familyId:null}),async id=>({id,name:'Actual',role:'ADMIN_TEACHER',accessRoleId:'r',accessRole:{isActive:roleActive}}));
  assert.deepEqual((await actual()).permissionKeys,['students.view']);
  permissions=['calendar.view'];
  assert.deepEqual((await actual()).permissionKeys,['calendar.view']);
  roleActive=false;
  assert.equal((await actual()).accessRoleActive,false);
});

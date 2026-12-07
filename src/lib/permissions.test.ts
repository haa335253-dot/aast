import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessSection, canApproveDocument, hasPermission } from './permissions';

test('RBAC separates issuing/operations from auditor/department users and has no issue approval permission', () => {
  assert.equal(hasPermission('auditor', 'view_audit_logs'), true);
  assert.equal(hasPermission('auditor', 'create_receipt'), false);
  assert.equal(hasPermission('auditor', 'issue_stock'), false);
  assert.equal(hasPermission('auditor', 'manage_users'), false);
  assert.equal(hasPermission('department_user', 'manage_items'), false);
  assert.equal(hasPermission('department_user', 'create_issue_request'), true);
  assert.equal(hasPermission('department_user', 'issue_stock'), false);
  assert.equal(hasPermission('department_user', 'approve_adjustment'), false);
  assert.equal(hasPermission('storekeeper', 'issue_stock'), true);
  assert.equal(hasPermission('warehouse_manager', 'issue_stock'), true);
  assert.equal(canAccessSection('department_user', 'users'), false);
  assert.equal(canAccessSection('super_admin', 'users'), true);
});

test('Self-approval remains strictly blocked for receipts, counts, and adjustments', () => {
  const selfCreator = canApproveDocument({
    currentUserId: 'user-1',
    currentUserRole: 'super_admin',
    createdBy: 'user-1',
    receivedBy: 'user-2',
    action: 'approve_receipt',
  });
  assert.equal(selfCreator.allowed, false);
  assert.equal(selfCreator.reason, 'self_approval_forbidden');

  const selfCounter = canApproveDocument({
    currentUserId: 'user-2',
    currentUserRole: 'approver',
    createdBy: 'user-1',
    countedBy: 'user-2',
    action: 'approve_stock_count',
  });
  assert.equal(selfCounter.allowed, false);
  assert.equal(selfCounter.reason, 'self_approval_forbidden');

  const independentApprover = canApproveDocument({
    currentUserId: 'user-3',
    currentUserRole: 'approver',
    createdBy: 'user-1',
    action: 'approve_adjustment',
  });
  assert.equal(independentApprover.allowed, true);
});

test('Storekeeper cannot approve receipts, counts, or adjustments', () => {
  assert.equal(
    canApproveDocument({
      currentUserId: 'user-3',
      currentUserRole: 'storekeeper',
      createdBy: 'user-1',
      action: 'approve_receipt',
    }).reason,
    'unauthorized_role'
  );
  assert.equal(
    canApproveDocument({
      currentUserId: 'user-3',
      currentUserRole: 'storekeeper',
      createdBy: 'user-1',
      action: 'approve_stock_count',
    }).reason,
    'unauthorized_role'
  );
  assert.equal(
    canApproveDocument({
      currentUserId: 'user-3',
      currentUserRole: 'storekeeper',
      createdBy: 'user-1',
      action: 'approve_adjustment',
    }).reason,
    'unauthorized_role'
  );
});

test('Printing permissions separate official approved printing from draft printing', () => {
  assert.equal(hasPermission('auditor', 'print_documents'), true);
  assert.equal(hasPermission('auditor', 'export_pdf'), true);
  assert.equal(hasPermission('auditor', 'print_draft_documents'), false);
  assert.equal(hasPermission('storekeeper', 'print_draft_documents'), true);
  assert.equal(hasPermission('warehouse_manager', 'print_documents'), true);
  assert.equal(hasPermission('warehouse_manager', 'export_pdf'), true);
});

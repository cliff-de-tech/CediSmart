const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const output = ts.transpileModule(fs.readFileSync('src/services/accountDeletion.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exportsObject = {};
vm.runInNewContext(output, { exports: exportsObject });
const { createAccountDeletionController } = exportsObject;

const target = { id: 'profile-a', phone: '+23300000001' };
const differentProfile = { id: 'profile-b', phone: '+23300000002' };

function harness({ active = target, remoteFailure = false, cleanupFailure = false } = {}) {
  const calls = [];
  const ownerQueues = new Map([['profile-a', ['a']], ['profile-b', ['b']], ['quarantined', ['legacy']]]);
  const controller = createAccountDeletionController();
  const deps = {
    getActiveProfile: () => active,
    deleteRemoteProfile: async owner => {
      calls.push(['delete', owner]);
      if (remoteFailure) throw new Error('network failed');
    },
    clearOwnerQueue: async owner => {
      calls.push(['clear', owner]);
      if (cleanupFailure) throw new Error('local storage failed');
      ownerQueues.delete(owner);
    },
    purgeOwnerReadCache: async owner => { calls.push(['purge', owner]); },
    removeSavedProfile: async phone => { calls.push(['remove', phone]); },
    clearLastLoginIfMatches: async phone => { calls.push(['last', phone]); },
  };
  return { controller, deps, calls, ownerQueues };
}

test('requires exactly DELETE before issuing account deletion, with no cleanup', async () => {
  const { controller, deps, calls } = harness();
  for (const text of ['', 'delete', 'Delete', ' DELETE', 'DELETE ', 'DELET', 'DELETEX']) {
    assert.equal(await controller.confirm(text, target, deps), 'invalid-confirmation');
  }
  assert.deepEqual(calls, []);
});

test('a changed or absent active profile is rejected before any network call', async () => {
  for (const active of [differentProfile, null, { ...target, phone: differentProfile.phone }]) {
    const { controller, deps, calls } = harness({ active });
    assert.equal(await controller.confirm('DELETE', target, deps), 'profile-changed');
    assert.deepEqual(calls, []);
  }
});

test('successful deletion purges only the explicit authenticated owner, preserving other and unknown legacy entries', async () => {
  const { controller, deps, calls, ownerQueues } = harness();
  assert.equal(await controller.confirm('DELETE', target, deps), 'deleted');
  assert.deepEqual(calls, [
    ['delete', target.id],
    ['clear', target.id],
    ['purge', target.id],
    ['remove', target.phone],
    ['last', target.phone],
  ]);
  assert.deepEqual([...ownerQueues.keys()], ['profile-b', 'quarantined']);
});

test('remote deletion errors never clear local data or report success', async () => {
  const { controller, deps, calls, ownerQueues } = harness({ remoteFailure: true });
  assert.equal(await controller.confirm('DELETE', target, deps), 'failed');
  assert.deepEqual(calls, [['delete', target.id]]);
  assert.deepEqual([...ownerQueues.keys()], ['profile-a', 'profile-b', 'quarantined']);
  assert.equal(controller.isBusy(), false);
});

test('duplicate confirmations while pending result in only one remote deletion', async () => {
  const { controller, deps, calls } = harness();
  let resolveRemote;
  deps.deleteRemoteProfile = owner => {
    calls.push(['delete', owner]);
    return new Promise(resolve => { resolveRemote = resolve; });
  };
  const pending = controller.confirm('DELETE', target, deps);
  assert.equal(controller.isBusy(), true);
  assert.equal(await controller.confirm('DELETE', target, deps), 'in-progress');
  assert.deepEqual(calls, [['delete', target.id]]);
  resolveRemote();
  assert.equal(await pending, 'deleted');
  assert.equal(controller.isBusy(), false);
  assert.equal(calls.filter(([name]) => name === 'delete').length, 1);
});

test('server success with local cleanup failure remains success with warning and continues other cleanup', async () => {
  const { controller, deps, calls, ownerQueues } = harness({ cleanupFailure: true });
  assert.equal(await controller.confirm('DELETE', target, deps), 'deleted-with-cleanup-warning');
  assert.deepEqual(calls, [
    ['delete', target.id],
    ['clear', target.id],
    ['purge', target.id],
    ['remove', target.phone],
    ['last', target.phone],
  ]);
  assert.deepEqual([...ownerQueues.keys()], ['profile-a', 'profile-b', 'quarantined']);
});

// Exercise the actual confirmation component with a small React Native tree
// mock, not a device or live endpoint. The service tests above cover the
// destructive boundary; these assertions check the Android entry controls.
function confirmationComponent(platform) {
  let value = '';
  const jsx = (type, props) => ({ type, props });
  const componentOutput = ts.transpileModule(fs.readFileSync('src/components/shared/AccountDeletionConfirmation.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const componentExports = {};
  const native = Object.fromEntries(['ActivityIndicator', 'KeyboardAvoidingView', 'Modal', 'ScrollView', 'Text', 'TextInput', 'TouchableOpacity', 'View'].map(name => [name, name]));
  native.Platform = { OS: platform };
  vm.runInNewContext(componentOutput, {
    exports: componentExports,
    require(name) {
      if (name === 'react') return { useState: () => [value, next => { value = next; }] };
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (name === 'react-native') return native;
      if (name === '../../services/accountDeletion') return exportsObject;
      throw new Error('Unexpected dependency ' + name);
    },
  });
  return componentExports.AccountDeletionConfirmation;
}

function findElement(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const result = findElement(child, predicate);
    if (result) return result;
  }
}

test('Android and iOS confirmation modals only enable deletion after exactly DELETE', () => {
  for (const platform of ['android', 'ios']) {
    const render = confirmationComponent(platform);
    const typed = [];
    const props = { target, isDark: false, error: '', busy: false, onCancel() {}, onConfirm: text => typed.push(text) };
    let tree = render(props);
    const button = () => findElement(tree, n => n.type === 'TouchableOpacity' && n.props.accessibilityLabel === 'Permanently delete account');
    const field = () => findElement(tree, n => n.type === 'TextInput');
    assert.equal(tree.type, 'Modal');
    assert.equal(button().props.disabled, true);
    button().props.onPress();
    assert.deepEqual(typed, []);
    field().props.onChangeText('DELET');
    tree = render(props);
    assert.equal(button().props.disabled, true);
    field().props.onChangeText('DELETE');
    tree = render(props);
    assert.equal(button().props.disabled, false);
    button().props.onPress();
    assert.deepEqual(typed, ['DELETE']);
  }
});

test('Android hardware Back dismisses an idle confirmation but not a pending request', () => {
  const render = confirmationComponent('android');
  const canceled = [];
  const props = { target, isDark: true, error: '', busy: false, onCancel() { canceled.push(true); }, onConfirm() {} };
  const idle = render(props);
  idle.props.onRequestClose();
  assert.deepEqual(canceled, [true]);
  const pending = render({ ...props, busy: true });
  pending.props.onRequestClose();
  assert.deepEqual(canceled, [true]);
  for (const button of ['Permanently delete account', undefined]) {
    const node = findElement(pending, n => n.type === 'TouchableOpacity' && n.props.accessibilityLabel === button);
    assert.equal(node.props.disabled, true);
  }
  assert.equal(findElement(pending, n => n.type === 'TextInput').props.editable, false);
});

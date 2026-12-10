<script setup lang="ts">
// Fixture: a ref whose type declares its own method, as VueUse's `computedWithControl` does
declare const RefSymbol: unique symbol
interface Ref<T> {
  value: T
  [RefSymbol]: true
}
interface ControlledRef<T> extends Ref<T> {
  trigger: () => void
}
declare function controlRef<T>(source: T): ControlledRef<T>

const counter = controlRef(1)
counter.trigger()
const doubled = counter ? 2 : 0
const label = counter.toString()
</script>

<template>
  <p>{{ doubled }} {{ label }}</p>
</template>

<script lang="ts">
export const LABEL = 'x'
</script>

<script setup lang="ts">
function read(): number {
  const unused = 1

  return late
}
const late = 1
</script>

<template>
  <p>{{ read() }}</p>
</template>

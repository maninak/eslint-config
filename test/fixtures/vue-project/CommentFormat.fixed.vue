<script setup lang="ts">
// This script comment runs past the ninety-five column limit by a good many words, so
// it fills.
const count = 1
</script>

<template>
  <!-- @case template-fill -->
  <!--
    This template comment runs past the ninety-five column limit, so it takes the block shape.
  -->
  <div class="a">{{ count }}</div>
  <!-- @case template-multi-line-fill -->
  <!--
    This template comment line runs past the ninety-five column limit by a good number of
    words, so the text below it comes along.

    The next paragraph stays.
  -->
  <div class="a"></div>
  <!-- @case template-url-silent -->
  <!-- https://example.com/a/really/long/path/segment/with/no/spaces/at/all/that/cannot/wrap/at/all/ok -->
  <!-- @case template-short-stays -->
  <!-- A short template comment -->
  <!-- @case template-directives-stay -->
  <!-- eslint-disable-next-line vue/no-v-html, vue/no-v-text-v-html-on-component, vue/no-useless-v-bind -->
  <div class="a"></div>
  <!-- @vue-ignore this directive runs past the ninety-five column limit by a good number of words -->
  <!-- @case template-banner-stays -->
  <!--! This banner keeps its exact shape, however long it runs, and past the ninety-five limit too -->
  <!-- @case template-markup-reports -->
  <!-- <div class="a commented out line of markup that runs far past the ninety-five column limit"></div> -->
  <!-- @case template-markup-attribute-reports -->
  <!--
    <span
      class="a commented out attribute of markup that runs far past the ninety-five column limit"
    ></span>
    <button
      @click.prevent="a commented out handler with a modifier that runs past the ninety-five limit"
      class="aaa
        a long value spanning lines inside a commented out attribute that runs far past the limit
        short"
    ></button>
  -->
  <!-- @case template-attribute-only-reports -->
  <!--
    class="a commented out attribute of markup with no tag at all that runs far past the ninety-five limit"
  -->
  <!-- @case template-bare-attribute-first-reports -->
  <!--
    v-else aria-label="a commented out attribute after a bare one that runs far past the ninety-five limit"
  -->
  <!-- @case template-mid-line-tag-reports -->
  <!--
    old: <button class="aaa
      a long value spanning lines inside a commented out attribute that runs far far far past the limit
      short"></button>
  -->
  <!-- @case template-bound-attribute-reports -->
  <!-- :class="{ 'a-commented-out-bound-class': isActive, 'another-bound-class-name': isOpen }" -->
  <!-- @case template-tag-in-prose-fills -->
  <!--
    This comment names the <slot> element in its prose and runs past the ninety-five
    column limit.
  -->
  <!-- @case template-trailing-reports -->
  <div class="a"></div><!-- This comment follows markup on its line and runs past the column limit -->
</template>

<style scoped>
/* @case style-fill */
/*
 * This style line runs past the ninety-five column limit, so it fills with the rest of its
 * text paragraph down to the end.
 */
.a {
  /*
   * This nested style comment runs past the ninety-five column limit, so it takes the shape.
   */
  color: red;
}

/* @case style-shape */
/*
 * Text on the opener
 * and no stars below it
 */

/* @case style-doc-block-stays */
/**
 * A doc block keeps its stars
 */

/* @case style-banner-stays */
/*! This banner keeps its exact shape, however long it runs, and past the ninety-five limit too. */

/* @case style-directives-stay */
/* eslint-disable
   vue-scoped-css/no-unused-selector
*/
/* stylelint-disable
   color-named
*/

/* @case style-strings-and-urls-are-not-comments */
.a::before {
  content: '/* this string is no comment, however far past the ninety-five column limit it runs */';
  background: url(https://example.com/*/this/url/is/no/comment/however/far/past/the/limit/it/runs/at/all/*/);
}
</style>

<style scoped lang="scss">
// A scss line comment runs past the ninety-five column limit and stays, since scss is not linted.
/* A scss block comment runs past the ninety-five column limit and stays, since scss is not read. */
</style>
